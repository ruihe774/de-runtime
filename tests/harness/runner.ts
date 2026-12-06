// Copyright 2018-2026 the Deno authors. MIT license.

// Runs the `Deno.test` cases of a single test file under de-runtime.
//
//   de-runtime run -A --import-map=import_map.json tests/harness/runner.ts \
//     <test-file> [--filter=<substring>]
//
// `Deno.test` is a no-op outside `deno test`, so this script installs a
// collecting implementation, imports the test file, runs the collected cases
// one after another and reports each result as a line on stdout:
//
//   \n#$#$#{"type":"test","name":...,"status":"ok"|"failed"|"ignored",...}
//
// Other events: "start" (a test begins), "error" (a failing beforeAll/afterAll
// hook or an uncaught error between tests: fails the file), "file-error" (the
// file did not load), "warning", "exit" (a test with `sanitizeExit: false`
// exited) and, last, "summary" (the counts, whether `only` was used). The exit
// code is 1 if a test failed, `only` was used or an "error" was reported. The
// harness (main.ts) treats a run without "summary", or whose exit code does not
// match it, as incomplete.
//
// Supported: ignore/only, per-test `permissions` (needs the harness ops from
// runtime/ops/permissions.rs), steps, the exit sanitizer and the module-level hooks.
//
// NOT enforced: `sanitizeOps` and `sanitizeResources`. They are accepted and
// ignored; the summary says so. Porting cli/tools/test/sanitizers.rs on top of
// deno_core's RuntimeActivityStats would be needed to enforce them.

const MARKER = "\n#$#$#";
const encoder = new TextEncoder();

function emit(event: Record<string, unknown>) {
  const bytes = encoder.encode(MARKER + JSON.stringify(event) + "\n");
  let written = 0;
  while (written < bytes.byteLength) {
    written += Deno.stdout.writeSync(bytes.subarray(written));
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- test callbacks take arbitrary arguments
type Fn = (...args: any[]) => unknown;

interface TestDef {
  name: string;
  fn: Fn;
  ignore?: boolean;
  only?: boolean;
  permissions?: unknown;
  sanitizeExit?: boolean;
  // Accepted and ignored, see the header.
  sanitizeOps?: boolean;
  sanitizeResources?: boolean;
}

// Deno.test overloads: (def) | (name, fn) | (name, options, fn) |
// (options, fn) | (fn).
function parseArgs(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- forwards Deno.test arguments of any shape
  args: any[],
  extra: Partial<TestDef> = {},
): TestDef {
  let def: Partial<TestDef>;
  if (typeof args[0] === "string") {
    if (args.length >= 3) {
      def = { ...args[1], name: args[0], fn: args[2] };
    } else {
      def = { name: args[0], fn: args[1] };
    }
  } else if (typeof args[0] === "function") {
    def = { name: args[0].name, fn: args[0] };
  } else if (typeof args[1] === "function") {
    def = { name: args[1].name, ...args[0], fn: args[1] };
  } else {
    def = { ...args[0] };
  }
  if (typeof def.fn !== "function") {
    throw new TypeError("Deno.test requires a test function");
  }
  if (!def.name) throw new TypeError("The test name can't be empty");
  return { ...def, ...extra } as TestDef;
}

// ---- permissions -----------------------------------------------------------

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- reads Deno's internal symbol, which is not in the public types
const ops = (Deno as any)[(Deno as any).internal]?.core?.ops;
const canPledge = typeof ops?.op_pledge_test_permissions === "function";
let warnedNoPledge = false;

function pathFromUrl(p: unknown): unknown {
  if (p instanceof URL) {
    const path = decodeURIComponent(p.pathname);
    return /^\/[A-Za-z]:/.test(path) ? path.slice(1) : path; // C:/x on Windows
  }
  return p;
}

// Mirrors `serializePermissions` in runtime/js/10_permissions.js.
function serializePermissions(permissions: unknown): unknown {
  if (typeof permissions !== "object" || permissions === null) {
    return permissions;
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- permissions option is a loose user-supplied shape
  const input = permissions as any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- output copy of that loose shape
  const out: any = { __proto__: null };
  for (const key of ["read", "write", "run", "ffi", "import"]) {
    out[key] = Array.isArray(input[key])
      ? input[key].map(pathFromUrl)
      : input[key];
  }
  for (const key of ["env", "net", "sys"]) {
    out[key] = Array.isArray(input[key]) ? input[key].slice() : input[key];
  }
  return out;
}

async function withPermissions<T>(
  permissions: unknown,
  fn: () => Promise<T>,
): Promise<T> {
  if (!permissions) return await fn();
  if (!canPledge) {
    if (!warnedNoPledge) {
      warnedNoPledge = true;
      emit({ type: "warning", message: "permissions option not enforced" });
    }
    return await fn();
  }
  const token = ops.op_pledge_test_permissions(
    serializePermissions(permissions),
  );
  try {
    return await fn();
  } finally {
    ops.op_restore_test_permissions(token);
  }
}

// ---- exit sanitizer --------------------------------------------------------

const realExit = Deno.exit.bind(Deno);

async function withExitSanitizer<T>(
  sanitizeExit: boolean,
  fn: () => Promise<T>,
): Promise<T> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- patches members of the Deno namespace beyond its public types
  const ns = Deno as any;
  ns.exit = (code?: number) => {
    if (!sanitizeExit) {
      // Opted out of failing the test, but never exit silently.
      emit({ type: "exit", code: code ?? 0 });
      realExit(code ?? 0);
    }
    throw new Error(`Test case attempted to exit with exit code: ${code ?? 0}`);
  };
  try {
    const result = await fn();
    if (sanitizeExit && Deno.exitCode !== undefined && Deno.exitCode !== 0) {
      const code = Deno.exitCode;
      Deno.exitCode = 0;
      throw new Error(`Test case finished with exit code set to ${code}`);
    }
    return result;
  } finally {
    ns.exit = realExit;
  }
}

// ---- Deno.test -------------------------------------------------------------

const tests: TestDef[] = [];
const hooks = {
  beforeAll: [] as Fn[],
  afterAll: [] as Fn[],
  beforeEach: [] as Fn[],
  afterEach: [] as Fn[],
};

function test(...args: unknown[]) {
  tests.push(parseArgs(args));
}
test.ignore = (...args: unknown[]) => {
  tests.push(parseArgs(args, { ignore: true }));
};
test.only = (...args: unknown[]) => {
  tests.push(parseArgs(args, { only: true }));
};
for (const kind of Object.keys(hooks) as (keyof typeof hooks)[]) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- attaches harness-only hook members that Deno.test does not declare
  (test as any)[kind] = (fn: Fn) => hooks[kind].push(fn);
}
// Sanitizers are not enforced, so there is nothing to configure.
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- attaches a harness-only member that Deno.test does not declare
(test as any).sanitizer = () => {};
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- replaces Deno.test with the harness implementation
(Deno as any).test = test;

// ---- running ---------------------------------------------------------------

class TestContext {
  name: string;
  origin: string;
  #parent: TestContext | null;
  #pending = 0;
  failedSteps = 0;
  stepErrors: unknown[] = [];
  stepsRun = 0;

  constructor(name: string, origin: string, parent: TestContext | null) {
    this.name = name;
    this.origin = origin;
    this.#parent = parent;
  }

  get pending() {
    return this.#pending;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- step() forwards the Deno.test step arguments unchanged
  async step(...args: any[]): Promise<boolean> {
    const def = parseArgs(args);
    const child = new TestContext(def.name, this.origin, this);
    this.stepsRun++;
    if (def.ignore) return true;
    this.#pending++;
    try {
      await def.fn(child);
      if (child.pending > 0) {
        throw new Error(
          `Started test step "${child.name}" has unfinished sub-steps`,
        );
      }
      if (child.failedSteps > 0) {
        throw new Error(`${child.failedSteps} test step(s) failed.`);
      }
      return true;
    } catch (e) {
      this.failedSteps++;
      this.stepErrors.push(
        new Error(`step "${def.name}" failed: ${describeError(e)}`),
      );
      return false;
    } finally {
      this.#pending--;
    }
  }
}

// Failure currently attributed to the running test by uncaught errors.
let currentErrors: unknown[] | null = null;
// Errors that belong to no test (a failing hook, an uncaught error between
// tests); each fails the file, as in `deno test`.
let outsideErrors = 0;

function describeError(e: unknown): string {
  if (e instanceof Error) return e.stack ?? `${e.name}: ${e.message}`;
  return typeof e === "string" ? e : Deno.inspect(e);
}

function reportOutside(where: string, error: unknown) {
  outsideErrors++;
  emit({ type: "error", where, error: describeError(error) });
}

// Uncaught errors while a test runs fail that test. One that arrives between
// tests (a socket erroring after the test closed it, say) cannot be blamed on
// a test: it fails the file instead, and the remaining tests still run.
function onUncaught(ev: Event, error: unknown) {
  ev.preventDefault();
  if (currentErrors) currentErrors.push(error);
  else reportOutside("uncaught error outside a test", error);
}
globalThis.addEventListener("unhandledrejection", (ev) =>
  onUncaught(ev, (ev as PromiseRejectionEvent).reason),
);
globalThis.addEventListener("error", (ev) =>
  onUncaught(ev, (ev as ErrorEvent).error ?? (ev as ErrorEvent).message),
);

async function runOne(def: TestDef, origin: string) {
  emit({ type: "start", name: def.name });
  const start = performance.now();
  const errors: unknown[] = [];
  currentErrors = errors;
  const ctx = new TestContext(def.name, origin, null);
  try {
    for (const hook of hooks.beforeEach) await hook();
    await withPermissions(def.permissions, () =>
      withExitSanitizer(def.sanitizeExit !== false, async () => {
        await def.fn(ctx);
      }),
    );
    for (const hook of hooks.afterEach) await hook();
    if (ctx.pending > 0) {
      errors.push(new Error("Test finished with unawaited test steps"));
    } else if (ctx.failedSteps > 0) {
      errors.push(
        new Error(`${ctx.failedSteps} test step(s) failed.`),
        ...ctx.stepErrors,
      );
    }
  } catch (e) {
    errors.push(e);
  }
  // Let closes the test started finish before the next test runs (the tests
  // reuse fixed ports and upstream's sanitizers waited here as well), and let
  // uncaught errors from the test's tail surface so they fail this test.
  await new Promise((r) => setTimeout(r, 0));
  currentErrors = null;
  emit({
    type: "test",
    name: def.name,
    status: errors.length ? "failed" : "ok",
    ms: Math.round(performance.now() - start),
    error: errors.length ? errors.map(describeError).join("\n\n") : undefined,
  });
  return errors.length === 0;
}

async function main() {
  const [file, ...rest] = Deno.args;
  const filter = rest.find((a) => a.startsWith("--filter="))?.slice(9);
  const cwd = Deno.cwd().replaceAll("\\", "/");
  const origin = /^[A-Za-z]:[\\/]/.test(file)
    ? new URL(`file:///${file.replaceAll("\\", "/")}`).href // an absolute Windows path
    : new URL(file, `file://${cwd.startsWith("/") ? "" : "/"}${cwd}/`).href;

  try {
    await import(origin);
  } catch (e) {
    emit({ type: "file-error", error: describeError(e) });
    realExit(1);
  }

  // Tests the harness skips because the environment lacks something they need
  // (see "conditional" in the expectations); reported as ignored.
  const skip = new Set<string>(
    JSON.parse(Deno.env.get("DE_HARNESS_SKIP") || "[]"),
  );

  const hasOnly = tests.some((t) => t.only);
  let failed = 0,
    passed = 0,
    ignored = 0;
  let beforeAllFailed = false;
  for (const hook of hooks.beforeAll) {
    try {
      await hook();
    } catch (e) {
      // The tests would run without what the hook sets up: run none of them.
      reportOutside("beforeAll hook", e);
      beforeAllFailed = true;
      break;
    }
  }
  for (const def of beforeAllFailed ? [] : tests) {
    if (filter && !def.name.includes(filter)) continue;
    if (def.ignore || skip.has(def.name) || (hasOnly && !def.only)) {
      ignored++;
      emit({ type: "test", name: def.name, status: "ignored", ms: 0 });
      continue;
    }
    if (await runOne(def, origin)) passed++;
    else failed++;
  }
  for (const hook of beforeAllFailed ? [] : hooks.afterAll) {
    try {
      await hook();
    } catch (e) {
      reportOutside("afterAll hook", e);
    }
  }
  emit({
    type: "summary",
    passed,
    failed,
    ignored,
    // A run with `only` fails, as `deno test` makes it fail, so that a
    // focused test is not committed.
    only: hasOnly,
    errors: outsideErrors,
    sanitizers: "ops/resources not enforced",
  });
  // Leaked handles would keep the event loop alive: exit explicitly.
  realExit(failed > 0 || hasOnly || outsideErrors > 0 ? 1 : 0);
}

await main();
