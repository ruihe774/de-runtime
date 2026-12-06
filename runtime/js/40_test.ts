// Copyright 2018-2026 the Deno authors. MIT license.

// The JavaScript half of `de-runtime test` (the driver is cli/test_driver.rs).
//
// Nothing happens when this module is evaluated: the snapshot is shared with
// `run`. In test mode the driver calls `Deno[Deno.internal].testRunner(filter)`
// before it loads the test file, so that `Deno.test` is the collecting
// implementation below. That call returns the function that runs the collected
// tests, which the driver keeps and calls after the file has been evaluated. Every
// result goes to the Rust reporter through `op_test_report`.
//
// The runner is not reachable from the programs it runs: `Deno[Deno.internal]` is
// visible to user code, and the permission ops below can undo a
// `Deno.permissions.revoke()`. So `testRunner` refuses to start unless the
// embedder asked for test mode (`op_test_enabled`: only the main worker of
// `de-runtime test`, not `run` and not a Web Worker), and removes itself from
// `internals` when it starts, before any test code runs.
//
// Supported: ignore/only, each, steps, the module-level hooks
// (`Deno.test.beforeAll`, ...), the exit sanitizer, the per-test `permissions`
// option, `--filter` (a substring, or `/regex/`).
//
// NOT enforced: `sanitizeOps` and `sanitizeResources`: they are accepted and
// ignored. Like upstream's, the `permissions` option does not apply to dynamic
// `import()`: the module loader checks against the permissions the worker started with.

import { core, internals, primordials } from "ext:core/mod.js";
import {
  op_main_module,
  op_pledge_test_permissions,
  op_restore_test_permissions,
  op_test_enabled,
  op_test_report,
} from "ext:core/ops";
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
  FunctionPrototypeApply,
  JSONStringify,
  MathRound,
  MathTrunc,
  Number,
  NumberIsNaN,
  ObjectAssign,
  ObjectPrototypeIsPrototypeOf,
  Promise,
  RegExpPrototypeTest,
  SafeArrayIterator,
  SafeRegExp,
  String,
  StringPrototypeEndsWith,
  StringPrototypeIncludes,
  StringPrototypeReplace,
  StringPrototypeSlice,
  StringPrototypeSplit,
  StringPrototypeStartsWith,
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
  const token = op_pledge_test_permissions(serializePermissions(permissions));
  try {
    return await fn();
  } finally {
    op_restore_test_permissions(token);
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
// Sanitizers are not enforced, so the options are only checked.
test.sanitizer = (options: unknown) => {
  if (typeof options !== "object" || options === null) {
    throw new TypeError("Deno.test.sanitizer: options must be an object");
  }
};

// ---- Deno.test.each --------------------------------------------------------

// Matches a `printf`-style token (`%s`, `%d`, `%i`, `%f`, `%j`, `%o`, `%O`,
// `%#`, `%%`) or a `$`-prefixed object path (`$foo`, `$foo.bar`) inside a
// `Deno.test.each()` name template.
const EACH_NAME_TOKEN = new SafeRegExp(
  "%[sdifjoO#%]|\\$[\\w$]+(?:\\.[\\w$]+)*",
  "g",
);

// Strings are inserted into a generated test name verbatim; everything else is
// JSON-encoded (`String` for what JSON can't represent, such as a `bigint`).
function eachStringify(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    const json = JSONStringify(value) as string | undefined;
    return json === undefined ? String(value) : json;
  } catch {
    return String(value);
  }
}

// Resolves a dotted `$`-path (`foo.bar`) against a row.
function eachResolvePath(row: unknown, path: string): unknown {
  const parts = StringPrototypeSplit(path, ".");
  let current = row;
  for (let i = 0; i < parts.length; i++) {
    if (current === null || current === undefined) return undefined;
    current = (current as Record<string, unknown>)[parts[i]!];
  }
  return current;
}

// The name of one `Deno.test.each()` case: the template with the row and its
// zero-based index interpolated.
function formatEachName(template: unknown, row: unknown, index: number) {
  if (typeof template !== "string") {
    throw new TypeError("Deno.test.each: test name must be a string");
  }
  const positional = ArrayIsArray(row) ? row : [row];
  let argIndex = 0;
  return StringPrototypeReplace(
    template,
    EACH_NAME_TOKEN,
    (token: string): string => {
      if (token === "%%") return "%";
      if (token === "%#") return String(index);
      if (token[0] === "$") {
        return eachStringify(
          eachResolvePath(row, StringPrototypeSlice(token, 1)),
        );
      }
      const value: unknown = positional[argIndex++];
      switch (token) {
        case "%s":
          return String(value);
        case "%d":
        case "%i": {
          const n = Number(value);
          return NumberIsNaN(n) ? "NaN" : String(MathTrunc(n));
        }
        case "%f":
          return String(Number(value));
        default: // %j, %o, %O
          return eachStringify(value);
      }
    },
  );
}

// `Deno.test.each(cases)(name, [options,] fn)` (and `.only.each`, `.ignore.each`,
// which pass `extra`) registers one test per case; `fn` gets the row's values
// (a row that is not an array is one value), then the test context.
function createEach(extra?: Partial<TestDef>) {
  return function each(cases: unknown) {
    if (!ArrayIsArray(cases)) {
      throw new TypeError("Deno.test.each: expected an array of test cases");
    }
    return function (name: unknown, optionsOrFn: unknown, maybeFn?: unknown) {
      let options: unknown;
      let fn: unknown;
      if (typeof optionsOrFn === "function") {
        fn = optionsOrFn;
      } else {
        options = optionsOrFn;
        fn = maybeFn;
      }
      if (typeof fn !== "function") {
        throw new TypeError("Deno.test.each: missing test function");
      }
      let index = 0;
      for (const row of new SafeArrayIterator(cases as unknown[])) {
        const caseName = formatEachName(name, row, index);
        const values = ArrayIsArray(row) ? row : [row];
        const caseFn = (t: TestContext) =>
          FunctionPrototypeApply(fn as TestFn, undefined, [
            ...new SafeArrayIterator(values as unknown[]),
            t,
          ]);
        ArrayPrototypePush(
          tests,
          parseArgs(
            options === undefined
              ? [caseName, caseFn]
              : [caseName, options, caseFn],
            extra,
          ),
        );
        index++;
      }
    };
  };
}
(test as unknown as { each: unknown }).each = createEach();
(test.only as unknown as { each: unknown }).each = createEach({ only: true });
(test.ignore as unknown as { each: unknown }).each = createEach({
  ignore: true,
});

// ---- running ---------------------------------------------------------------

function describeError(e: unknown): string {
  if (core.isNativeError(e)) {
    const stack = (e as Error).stack ?? `${e.name}: ${e.message}`;
    // The frames of this module and of the driver's scripts are noise in a
    // test's failure.
    return ArrayPrototypeJoin(
      ArrayPrototypeFilter(
        StringPrototypeSplit(stack, "\n"),
        (line: string) =>
          !StringPrototypeIncludes(line, "ext:runtime/40_test.js") &&
          !StringPrototypeIncludes(line, "[de:test-"),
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

// Runs every hook, also after one throws (as upstream does); the first error
// is returned. `reversed`: last registered first (`afterEach`).
async function callHooks(
  list: HookFn[],
  reversed: boolean,
): Promise<unknown[]> {
  const errors: unknown[] = [];
  for (let n = 0; n < list.length; n++) {
    const hook = list[reversed ? list.length - 1 - n : n]!;
    try {
      await hook();
    } catch (e) {
      if (errors.length === 0) ArrayPrototypePush(errors, e);
    }
  }
  return errors;
}

async function runOne(def: TestDef, origin: string) {
  report({ type: "start", name: def.name });
  const start = performance.now();
  const errors: unknown[] = [];
  currentErrors = errors;
  const context = new Context(def.name, origin);
  const beforeErrors = await callHooks(hooks.beforeEach, false);
  if (beforeErrors.length > 0) {
    // The test does not run, but what the hooks that did run set up is
    // cleaned up. Their errors would only hide the one that failed the test.
    ArrayPrototypePush(errors, beforeErrors[0]);
    await callHooks(hooks.afterEach, true);
  } else {
    try {
      await withPermissions(def.permissions, () =>
        withExitSanitizer(def.sanitizeExit !== false, async () => {
          await def.fn(context);
        }),
      );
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
    // After a failed test too: the next test must not inherit its state.
    const afterErrors = await callHooks(hooks.afterEach, true);
    if (afterErrors.length > 0) ArrayPrototypePush(errors, afterErrors[0]);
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

/**
 * Makes `Deno.test` collect the tests, catches uncaught errors, and returns the
 * function that runs what was collected (see the header: only `de-runtime test`
 * can call this, once).
 */
function install(filter: string | null): () => Promise<void> {
  if (!op_test_enabled()) {
    throw new Error("The test runner is only available to de-runtime test");
  }
  delete (internals as { testRunner?: unknown }).testRunner;
  (globalThis.Deno as unknown as TestNamespace).test = test;
  const target = globalThis as unknown as Listenable;
  target.addEventListener("unhandledrejection", (event) =>
    onUncaught(event, event.reason),
  );
  target.addEventListener("error", (event) =>
    onUncaught(event, event.error ?? event.message),
  );
  return () => run(filter);
}

/**
 * Whether a test name is selected by `--filter`: it contains the text, or, for
 * `/text/`, matches the regular expression (JavaScript syntax; upstream's is
 * Rust's). A regular expression that does not compile selects nothing.
 */
function nameFilter(filter: string | null): (name: string) => boolean {
  if (!filter) return () => true;
  if (
    StringPrototypeStartsWith(filter, "/") &&
    StringPrototypeEndsWith(filter, "/")
  ) {
    const source = StringPrototypeSlice(filter, 1, filter.length - 1);
    try {
      const regex = new SafeRegExp(source);
      return (name) => RegExpPrototypeTest(regex, name);
    } catch (e) {
      report({
        type: "warning",
        message: `invalid --filter regular expression: ${describeError(e)}`,
      });
      return () => false;
    }
  }
  return (name) => StringPrototypeIncludes(name, filter);
}

/** Runs the registered tests. */
async function run(filter: string | null): Promise<void> {
  const origin = op_main_module();
  const matches = nameFilter(filter);
  const selected = ArrayPrototypeFilter(tests, (t: TestDef) => matches(t.name));
  // Only the tests that are selected count: `only` on one that `--filter`
  // leaves out does not ignore the rest.
  const hasOnly = ArrayPrototypeSome(selected, (t: TestDef) => t.only);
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

internals.testRunner = install;
