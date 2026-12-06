// Copyright 2018-2026 the Deno authors. MIT license.

// The JavaScript half of `de-runtime test` (the driver is cli/test_driver.rs).
//
// Nothing happens when this module is evaluated: the snapshot is shared with
// `run`. In test mode the driver calls `Deno[Deno.internal].testRunner.install()`
// before it loads the test file, so that `Deno.test` is the collecting
// implementation below, and `.run(filter)` after the file has been evaluated. Every
// result goes to the Rust reporter through `op_test_report`.
//
// Supported: ignore/only, steps, the module-level hooks (`Deno.test.beforeAll`,
// ...), the exit sanitizer, `--filter`. Per-test `permissions` need the pledge ops
// of cli/test_ops.rs (not registered yet: the option is then ignored, with a
// warning).
//
// NOT enforced: `sanitizeOps` and `sanitizeResources`: they are accepted and
// ignored.

import { core, internals, primordials } from "ext:core/mod.js";
import { op_main_module, op_test_report } from "ext:core/ops";
import { inspect } from "ext:deno_web/01_console.js";
import { setTimeout } from "ext:deno_web/02_timers.js";
import { performance } from "ext:deno_web/15_performance.js";
import { URL, URLPrototype } from "ext:deno_web/00_url.js";
import { exit, getExitCode, setExitCode } from "ext:deno_os/30_os.js";
const {
  ArrayIsArray,
  ArrayPrototypeFilter,
  ArrayPrototypeJoin,
  ArrayPrototypeMap,
  ArrayPrototypePush,
  ArrayPrototypeSome,
  Error,
  MathRound,
  ObjectAssign,
  ObjectPrototypeIsPrototypeOf,
  Promise,
  RegExpPrototypeTest,
  SafeRegExp,
  StringPrototypeIncludes,
  StringPrototypeSlice,
  StringPrototypeSplit,
  TypeError,
  decodeURIComponent,
} = primordials;

// `/C:/x`, the path of a file: URL on Windows.
const WINDOWS_DRIVE_PATH = new SafeRegExp("^/[A-Za-z]:");

// The context of a test or step: what the test function receives.
interface TestContext {
  name: string;
  origin: string;
  step(...args: unknown[]): Promise<boolean>;
}

type TestFn = (context: TestContext) => unknown;
type HookFn = () => unknown;

interface TestDef {
  name: string;
  fn: TestFn;
  ignore?: boolean;
  only?: boolean;
  permissions?: unknown;
  sanitizeExit?: boolean;
  // Accepted and ignored, see the header.
  sanitizeOps?: boolean;
  sanitizeResources?: boolean;
}

// The members of the global `Deno` this module touches beyond its public types.
interface TestNamespace {
  test: unknown;
  exit: (code?: number) => void;
}

// What the `unhandledrejection` and `error` events carry.
interface UncaughtEvent {
  preventDefault(): void;
  reason?: unknown;
  error?: unknown;
  message?: unknown;
}

interface Listenable {
  addEventListener(
    type: string,
    listener: (event: UncaughtEvent) => void,
  ): void;
}

function report(event: Record<string, unknown>) {
  op_test_report(event);
}

// Deno.test overloads: (def) | (name, fn) | (name, options, fn) |
// (options, fn) | (fn).
function parseArgs(args: unknown[], extra?: Partial<TestDef>): TestDef {
  const a0 = args[0];
  const a1 = args[1];
  let def: Partial<TestDef>;
  if (typeof a0 === "string") {
    if (args.length >= 3) {
      def = ObjectAssign({ __proto__: null }, a1, {
        name: a0,
        fn: args[2],
      }) as Partial<TestDef>;
    } else {
      def = { __proto__: null, name: a0, fn: a1 as TestFn } as Partial<TestDef>;
    }
  } else if (typeof a0 === "function") {
    def = {
      __proto__: null,
      name: a0.name,
      fn: a0 as TestFn,
    } as Partial<TestDef>;
  } else if (typeof a1 === "function") {
    def = ObjectAssign({ __proto__: null, name: a1.name }, a0, {
      fn: a1,
    }) as unknown as Partial<TestDef>;
  } else {
    def = ObjectAssign({ __proto__: null }, a0) as Partial<TestDef>;
  }
  if (typeof def.fn !== "function") {
    throw new TypeError("Deno.test requires a test function");
  }
  if (!def.name) throw new TypeError("The test name can't be empty");
  return ObjectAssign(def, extra) as TestDef;
}

// ---- permissions -----------------------------------------------------------

// The pledge ops are registered by the embedder (cli/test_ops.rs), not in the
// snapshot, so they are not importable: they are looked up when needed.
interface PledgeOps {
  op_pledge_test_permissions?: (permissions: unknown) => number;
  op_restore_test_permissions?: (token: number) => void;
}

let warnedNoPledge = false;

function pathFromUrl(p: unknown): unknown {
  if (ObjectPrototypeIsPrototypeOf(URLPrototype, p as object)) {
    const path = decodeURIComponent((p as InstanceType<typeof URL>).pathname);
    // C:/x on Windows
    return RegExpPrototypeTest(WINDOWS_DRIVE_PATH, path)
      ? StringPrototypeSlice(path, 1)
      : path;
  }
  return p;
}

function listOrValue(value: unknown, map?: (item: unknown) => unknown) {
  if (!ArrayIsArray(value)) return value;
  return map
    ? ArrayPrototypeMap(value, map)
    : ArrayPrototypeMap(value, (v) => v);
}

// Mirrors `serializePermissions` in runtime/js/10_permissions.ts.
function serializePermissions(permissions: unknown): unknown {
  if (typeof permissions !== "object" || permissions === null) {
    return permissions;
  }
  const input = permissions as Record<string, unknown>;
  const out: Record<string, unknown> = { __proto__: null } as never;
  const paths = ["read", "write", "run", "ffi", "import"];
  for (let i = 0; i < paths.length; i++) {
    out[paths[i]!] = listOrValue(input[paths[i]!], pathFromUrl);
  }
  const lists = ["env", "net", "sys"];
  for (let i = 0; i < lists.length; i++) {
    out[lists[i]!] = listOrValue(input[lists[i]!]);
  }
  return out;
}

async function withPermissions<T>(
  permissions: unknown,
  fn: () => Promise<T>,
): Promise<T> {
  if (!permissions) return await fn();
  const ops = core.ops as unknown as PledgeOps;
  const pledge = ops.op_pledge_test_permissions;
  const restore = ops.op_restore_test_permissions;
  if (!pledge || !restore) {
    if (!warnedNoPledge) {
      warnedNoPledge = true;
      report({ type: "warning", message: "permissions option not enforced" });
    }
    return await fn();
  }
  const token = pledge(serializePermissions(permissions));
  try {
    return await fn();
  } finally {
    restore(token);
  }
}

// ---- exit sanitizer --------------------------------------------------------

// `Deno.exit()` was called by a test with `sanitizeExit: false`. The driver ends
// the isolate, but how soon the termination takes effect is up to V8: nothing
// that runs meanwhile may be reported or started.
let exitCalled = false;

async function withExitSanitizer<T>(
  sanitizeExit: boolean,
  fn: () => Promise<T>,
): Promise<T> {
  const ns = globalThis.Deno as unknown as TestNamespace;
  ns.exit = (code?: number) => {
    if (!sanitizeExit) {
      // Opted out of failing the test, but never exit silently.
      exitCalled = true;
      report({ type: "exit", code: code ?? 0 });
      exit(code ?? 0);
    }
    throw new Error(`Test case attempted to exit with exit code: ${code ?? 0}`);
  };
  try {
    const result = await fn();
    if (sanitizeExit && getExitCode() !== 0) {
      const code = getExitCode();
      setExitCode(0);
      throw new Error(`Test case finished with exit code set to ${code}`);
    }
    return result;
  } finally {
    ns.exit = exit;
  }
}

// ---- Deno.test -------------------------------------------------------------

const tests: TestDef[] = [];
const hooks: Record<
  "beforeAll" | "afterAll" | "beforeEach" | "afterEach",
  HookFn[]
> = {
  beforeAll: [],
  afterAll: [],
  beforeEach: [],
  afterEach: [],
};

function test(...args: unknown[]) {
  ArrayPrototypePush(tests, parseArgs(args));
}
test.ignore = (...args: unknown[]) => {
  ArrayPrototypePush(tests, parseArgs(args, { ignore: true }));
};
test.only = (...args: unknown[]) => {
  ArrayPrototypePush(tests, parseArgs(args, { only: true }));
};
test.beforeAll = (fn: HookFn) => ArrayPrototypePush(hooks.beforeAll, fn);
test.afterAll = (fn: HookFn) => ArrayPrototypePush(hooks.afterAll, fn);
test.beforeEach = (fn: HookFn) => ArrayPrototypePush(hooks.beforeEach, fn);
test.afterEach = (fn: HookFn) => ArrayPrototypePush(hooks.afterEach, fn);
// Sanitizers are not enforced, so there is nothing to configure.
test.sanitizer = () => {};

// ---- running ---------------------------------------------------------------

function describeError(e: unknown): string {
  if (core.isNativeError(e)) {
    const stack = (e as Error).stack ?? `${e.name}: ${e.message}`;
    // The frames of this module are noise in a test's failure.
    return ArrayPrototypeJoin(
      ArrayPrototypeFilter(
        StringPrototypeSplit(stack, "\n"),
        (line: string) =>
          !StringPrototypeIncludes(line, "ext:runtime/40_test.js"),
      ),
      "\n",
    );
  }
  return typeof e === "string" ? e : inspect(e);
}

class Context implements TestContext {
  name: string;
  origin: string;
  #pending = 0;
  failedSteps = 0;
  stepErrors: unknown[] = [];

  constructor(name: string, origin: string) {
    this.name = name;
    this.origin = origin;
  }

  get pending() {
    return this.#pending;
  }

  async step(...args: unknown[]): Promise<boolean> {
    const def = parseArgs(args);
    const child = new Context(def.name, this.origin);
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
      ArrayPrototypePush(
        this.stepErrors,
        new Error(`step "${def.name}" failed: ${describeError(e)}`),
      );
      return false;
    } finally {
      this.#pending--;
    }
  }
}

// Failures currently attributed to the running test by uncaught errors.
let currentErrors: unknown[] | null = null;

function reportOutside(where: string, error: unknown) {
  report({ type: "error", where, error: describeError(error) });
}

// Uncaught errors while a test runs fail that test. One that arrives between
// tests (a socket erroring after the test closed it, say) cannot be blamed on
// a test: it fails the file instead, and the remaining tests still run.
function onUncaught(event: UncaughtEvent, error: unknown) {
  event.preventDefault();
  if (currentErrors) ArrayPrototypePush(currentErrors, error);
  else reportOutside("uncaught error outside a test", error);
}

async function runOne(def: TestDef, origin: string) {
  report({ type: "start", name: def.name });
  const start = performance.now();
  const errors: unknown[] = [];
  currentErrors = errors;
  const context = new Context(def.name, origin);
  try {
    for (let i = 0; i < hooks.beforeEach.length; i++) {
      await hooks.beforeEach[i]!();
    }
    await withPermissions(def.permissions, () =>
      withExitSanitizer(def.sanitizeExit !== false, async () => {
        await def.fn(context);
      }),
    );
    for (let i = 0; i < hooks.afterEach.length; i++) {
      await hooks.afterEach[i]!();
    }
    if (context.pending > 0) {
      ArrayPrototypePush(
        errors,
        new Error("Test finished with unawaited test steps"),
      );
    } else if (context.failedSteps > 0) {
      ArrayPrototypePush(
        errors,
        new Error(`${context.failedSteps} test step(s) failed.`),
      );
      for (let i = 0; i < context.stepErrors.length; i++) {
        ArrayPrototypePush(errors, context.stepErrors[i]);
      }
    }
  } catch (e) {
    ArrayPrototypePush(errors, e);
  }
  if (exitCalled) return;
  // Let what the test started finish before the next test runs, and let
  // uncaught errors from the test's tail surface so they fail this test.
  await new Promise((resolve) => setTimeout(resolve, 0));
  if (exitCalled) return;
  currentErrors = null;
  report({
    type: "test",
    name: def.name,
    status: errors.length ? "failed" : "ok",
    ms: MathRound(performance.now() - start),
    error: errors.length
      ? ArrayPrototypeJoin(ArrayPrototypeMap(errors, describeError), "\n\n")
      : null,
  });
}

/** Makes `Deno.test` collect the tests and catches uncaught errors. */
function install() {
  (globalThis.Deno as unknown as TestNamespace).test = test;
  const target = globalThis as unknown as Listenable;
  target.addEventListener("unhandledrejection", (event) =>
    onUncaught(event, event.reason),
  );
  target.addEventListener("error", (event) =>
    onUncaught(event, event.error ?? event.message),
  );
}

/** Runs the registered tests. */
async function run(filter: string | null): Promise<void> {
  const origin = op_main_module();
  const hasOnly = ArrayPrototypeSome(tests, (t: TestDef) => t.only);
  const selected = ArrayPrototypeFilter(
    tests,
    (t: TestDef) => !filter || StringPrototypeIncludes(t.name, filter),
  );
  report({ type: "plan", count: selected.length, only: hasOnly });

  let beforeAllFailed = false;
  for (let i = 0; i < hooks.beforeAll.length; i++) {
    try {
      await hooks.beforeAll[i]!();
    } catch (e) {
      // The tests would run without what the hook sets up: run none of them.
      reportOutside("beforeAll hook", e);
      beforeAllFailed = true;
      break;
    }
  }
  for (let i = 0; !beforeAllFailed && !exitCalled && i < selected.length; i++) {
    const def = selected[i]!;
    if (def.ignore || (hasOnly && !def.only)) {
      report({ type: "test", name: def.name, status: "ignored", ms: 0 });
      continue;
    }
    await runOne(def, origin);
  }
  for (
    let i = 0;
    !beforeAllFailed && !exitCalled && i < hooks.afterAll.length;
    i++
  ) {
    try {
      await hooks.afterAll[i]!();
    } catch (e) {
      reportOutside("afterAll hook", e);
    }
  }
}

internals.testRunner = { install, run };
