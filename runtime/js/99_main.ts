// Copyright 2018-2026 the Deno authors. MIT license.

// Remove Intl.v8BreakIterator because it is a non-standard API.
delete (Intl as unknown as { v8BreakIterator?: unknown }).v8BreakIterator;

import { core, internals, primordials } from "ext:core/mod.js";
const ops = core.ops;
import {
  op_bootstrap_args,
  op_bootstrap_is_from_unconfigured_runtime,
  op_bootstrap_no_color,
  op_bootstrap_pid,
  op_bootstrap_stderr_no_color,
  op_bootstrap_stdout_no_color,
  op_get_ext_import_meta_proto,
  op_internal_log,
  op_main_module,
  op_ppid,
  op_proto_get_attempted,
  op_proto_set_attempted,
  op_set_format_exception_callback,
  op_snapshot_options,
  op_worker_close,
  op_worker_get_type,
  op_worker_maybe_wait_for_debugger,
  op_worker_post_message,
  op_worker_post_message_raw,
  op_worker_recv_message,
  op_worker_recv_message_sync,
  op_worker_sync_fetch,
} from "ext:core/ops";
const {
  ArrayPrototypeFilter,
  ArrayPrototypeIncludes,
  ArrayPrototypeMap,
  Error,
  ErrorPrototype,
  FunctionPrototypeBind,
  ObjectAssign,
  ObjectDefineProperties,
  ObjectDefineProperty,
  ObjectFreeze,
  ObjectGetOwnPropertyDescriptors,
  ObjectIsExtensible,
  ObjectKeys,
  ObjectPrototype,
  ObjectPrototypeIsPrototypeOf,
  ObjectSetPrototypeOf,
  Promise,
  PromisePrototypeThen,
  PromiseResolve,
  queueMicrotask,
  ReflectOwnKeys,
  Symbol,
  SymbolDispose,
  SymbolIterator,
  TypeError,
} = primordials;

/**
 * The positional array the Rust side passes to `bootstrap.mainRuntime` / `workerRuntime`
 * (see `runtime/web_worker.rs` and `runtime/worker.rs`).
 */
interface RuntimeOptions {
  0: string; // Deno version
  1: string | null; // `--location`
  2: number[]; // unstable feature ids
  4: boolean; // testing features
  7: boolean; // close on idle (workers)
  8: boolean; // standalone
  [index: number]: unknown;
}

function getSafeOwnPropertyDescriptors(object: object) {
  const descriptors: Record<PropertyKey, PropertyDescriptor> =
    ObjectGetOwnPropertyDescriptors(object);
  const safeDescriptors: Record<PropertyKey, PropertyDescriptor> = {
    __proto__: null,
  } as unknown as Record<PropertyKey, PropertyDescriptor>;
  const keys = ReflectOwnKeys(descriptors);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]!;
    safeDescriptors[key] = { __proto__: null, ...descriptors[key] };
  }
  return safeDescriptors;
}

const { isNativeError } = core;
import * as event from "ext:deno_web/02_event.js";
import * as location from "ext:deno_web/12_location.js";
import * as version from "ext:runtime/01_version.js";
import * as os from "ext:deno_os/30_os.js";
import {
  getConsoleInspectOptions,
  getDefaultInspectOptions,
  getStderrNoColor,
  inspectArgs,
  quoteString,
  setNoColorFns,
} from "ext:deno_web/01_console.js";
import * as performance from "ext:deno_web/15_performance.js";
import * as url from "ext:deno_web/00_url.js";
import * as geometry from "ext:deno_web/17_geometry.js";
import * as fetchMod from "ext:deno_fetch/26_fetch.js";
import * as messagePort from "ext:deno_web/13_message_port.js";
import {
  denoNs,
  denoNsUnstableById,
  unstableIds,
} from "ext:runtime/90_deno_ns.js";
import { errors } from "ext:runtime/01_errors.js";
import * as webidl from "ext:deno_webidl/00_webidl.js";
import {
  DOMException,
  QuotaExceededError,
} from "ext:deno_web/01_dom_exception.js";
import {
  unstableForWindowOrWorkerGlobalScope,
  windowOrWorkerGlobalScope,
} from "ext:runtime/98_global_scope_shared.js";
import {
  mainRuntimeGlobalProperties,
  memoizeLazy,
} from "ext:runtime/98_global_scope_window.js";
import { workerRuntimeGlobalProperties } from "ext:runtime/98_global_scope_worker.js";
import { SymbolMetadata } from "ext:deno_web/00_infra.js";
// eslint-disable-next-line deno-internal/prefer-primordials -- feature-detects Symbol.metadata, which primordials do not capture
if (Symbol.metadata) {
  // eslint-disable-next-line @typescript-eslint/only-throw-error -- rethrows a caught value or an abort reason, which can be anything
  throw "V8 supports Symbol.metadata now, no need to shim it";
}

ObjectDefineProperties(Symbol, {
  dispose: {
    __proto__: null,
    value: SymbolDispose,
    enumerable: false,
    writable: false,
    configurable: false,
  },
  metadata: {
    __proto__: null,
    value: SymbolMetadata,
    enumerable: false,
    writable: false,
    configurable: false,
  },
});

internals.isFromUnconfiguredRuntime = op_bootstrap_is_from_unconfigured_runtime;

// https://docs.rs/log/latest/log/enum.Level.html
const LOG_LEVELS = {
  error: 1,
  warn: 2,
  info: 3,
  debug: 4,
  trace: 5,
};

// The prototype object of `import.meta` for the runtime's own modules.
interface ExtImportMetaProto {
  log: (
    this: { url: string },
    levelStr: keyof typeof LOG_LEVELS,
    ...args: unknown[]
  ) => void;
}
(op_get_ext_import_meta_proto() as ExtImportMetaProto).log =
  function internalLog(
    this: { url: string },
    levelStr: keyof typeof LOG_LEVELS,
    ...args: unknown[]
  ) {
    const level = LOG_LEVELS[levelStr];
    const message = inspectArgs(
      args,
      getConsoleInspectOptions(getStderrNoColor()),
    );
    op_internal_log(this.url, level, message!);
  };

// Equivalent of import.meta.log for use in lazy-loaded (IIFE) scripts that
// lack access to import.meta.
internals.log = function internalLog(
  levelStr: keyof typeof LOG_LEVELS,
  ...args: unknown[]
) {
  const level = LOG_LEVELS[levelStr];
  const message = inspectArgs(
    args,
    getConsoleInspectOptions(getStderrNoColor()),
  );
  op_internal_log("ext:runtime", level, message!);
};

let windowIsClosing = false;
// `globalThis` as seen by the bootstrap code: the web globals the runtime
// installs on it are not part of the type-checked `lib`.
interface BootstrapGlobal {
  dispatchEvent(event: unknown): boolean;
  bootstrap?: unknown;
  pollForMessages?: unknown;
  hasMessageEventListener?: unknown;
  [key: symbol]: unknown;
}
const globalScope = globalThis as unknown as BootstrapGlobal;
let globalThis_: BootstrapGlobal;

function windowClose() {
  if (!windowIsClosing) {
    windowIsClosing = true;
    // Push a macrotask to exit after a promise resolve.
    // This is not perfect, but should be fine for first pass.
    void PromisePrototypeThen(PromiseResolve(), () =>
      core.createSystemTimer(
        () => {
          // This should be fine, since only Window/MainWorker has .close()
          os.exit(0);
        },
        0,
        true,
      ),
    );
  }
}

function workerClose() {
  if (isClosing) {
    return;
  }

  isClosing = true;
  op_worker_close();
}

function postMessage(message: unknown, transfer: object[]): void;
function postMessage(
  message: unknown,
  options?: messagePort.StructuredSerializeOptions,
): void;
function postMessage(
  message: unknown,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- an unconverted sequence or options bag, narrowed by webidl.type below
  transferOrOptions: any = undefined,
): void {
  const prefix =
    "Failed to execute 'postMessage' on 'DedicatedWorkerGlobalScope'";
  webidl.requiredArguments(arguments.length, 1, prefix);
  // Fast path: no transferables
  if (
    transferOrOptions === undefined ||
    transferOrOptions === null ||
    arguments.length <= 1
  ) {
    op_worker_post_message_raw(
      messagePort.serializeMessageData(message, (err: string) => {
        throw new DOMException(err, "DataCloneError");
      }),
    );
    return;
  }
  message = webidl.converters.any(message);
  let options;
  if (
    webidl.type(transferOrOptions) === "Object" &&
    transferOrOptions !== undefined &&
    transferOrOptions[SymbolIterator] !== undefined
  ) {
    const transfer = webidl.converters["sequence<object>"](
      transferOrOptions,
      prefix,
      "Argument 2",
    );
    options = { transfer };
  } else {
    options = webidl.converters.StructuredSerializeOptions(
      transferOrOptions,
      prefix,
      "Argument 2",
    );
  }
  const { transfer } = options;
  const data = messagePort.serializeJsMessageData(message, transfer);
  op_worker_post_message(data);
}

let isClosing = false;
let globalDispatchEvent!: (event: unknown) => boolean;
let closeOnIdle: boolean | undefined;

function hasMessageEventListener() {
  // the function name is kind of a misnomer, but we want to behave
  // as if we have message event listeners if a node message port is explicitly
  // refed (and the inverse as well)
  return (
    (event.listenerCount(globalThis, "message") > 0 &&
      !globalScope[messagePort.unrefParentPort]) ||
    messagePort.getRefedMessagePortsCount() > 0
  );
}

function dispatchWorkerMessage(data: messagePort.RecvMessageData) {
  let message, transferables;
  try {
    const v = messagePort.deserializeJsMessageData(data);
    message = v[0];
    transferables = v[1];
  } catch (err) {
    const errorEvent = new event.MessageEvent("messageerror", {
      cancelable: false,
      data: err,
    });
    event.setIsTrusted(errorEvent, true);
    globalDispatchEvent(errorEvent);
    return;
  }

  const msgEvent = new event.MessageEvent("message", {
    cancelable: false,
    data: message,
    // Skip the transferables filter for the common no-transferables case.
    // Passing `undefined` lets the MessageEvent constructor take its cheap
    // `ports == null` branch (a single frozen empty array, no iterator
    // validation) instead of allocating a filtered array per message.
    ports:
      transferables.length === 0
        ? undefined
        : ArrayPrototypeFilter(transferables, (t) =>
            ObjectPrototypeIsPrototypeOf(messagePort.MessagePortPrototype, t),
          ),
  });
  event.setIsTrusted(msgEvent, true);

  try {
    globalDispatchEvent(msgEvent);
  } catch (caught) {
    const e = caught as {
      message: string;
      lineNumber?: number;
      columnNumber?: number;
      fileName?: string;
    };
    const errorEvent = new event.ErrorEvent("error", {
      cancelable: true,
      message: e.message,
      lineno: e.lineNumber ? e.lineNumber + 1 : undefined,
      colno: e.columnNumber ? e.columnNumber + 1 : undefined,
      filename: e.fileName,
      error: e,
    });

    event.setIsTrusted(errorEvent, true);
    globalDispatchEvent(errorEvent);
    if (!errorEvent.defaultPrevented) {
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- rethrows a caught value or an abort reason, which can be anything
      throw e;
    }
  }
}

async function pollForMessages() {
  if (!globalDispatchEvent) {
    globalDispatchEvent = FunctionPrototypeBind(
      globalScope.dispatchEvent,
      globalThis,
    );
  }
  while (!isClosing) {
    const recvMessage =
      op_worker_recv_message() as Promise<messagePort.RecvMessageData | null>;
    // In a Node.js worker, unref() the op promise to prevent it from
    // keeping the event loop alive. This avoids the need to explicitly
    // call self.close() or worker.terminate().
    if (closeOnIdle) {
      core.unrefOpPromise(recvMessage);
    }
    const data = await recvMessage;
    if (data === null) break;
    op_worker_maybe_wait_for_debugger();
    dispatchWorkerMessage(data);
    // Drain messages already queued on the host side instead of taking the
    // async op + Promise path for each. The whole burst is processed within
    // this event-loop turn; the batch limit prevents starving the event loop
    // under a sustained flood.
    for (let i = 0; i < 1000 && !isClosing; i++) {
      const syncData =
        op_worker_recv_message_sync() as messagePort.JsMessageData | null;
      if (syncData === null) break;
      // Each message dispatch is its own task. Yield a microtask before
      // delivering this already-dequeued message so a handler that re-armed
      // itself in a microtask after the previous dispatch (e.g. reassigning
      // `onmessage` inside a `.then`) is installed first -- otherwise the
      // message reaches the stale handler and is lost. A synchronous
      // checkpoint can't help: V8 won't run microtasks reentrantly while we
      // are already inside one.
      await new Promise<void>((resolve) => queueMicrotask(() => resolve()));
      if (isClosing) break;
      op_worker_maybe_wait_for_debugger();
      dispatchWorkerMessage(syncData);
    }
  }
}

let loadedMainWorkerScript = false;

function importScripts(...urls: string[]) {
  if ((op_worker_get_type() as "classic" | "module") !== "classic") {
    throw new TypeError("Cannot import scripts in a module worker");
  }

  const baseUrl = location.getLocationHref();
  const parsedUrls = ArrayPrototypeMap(urls, (scriptUrl): string => {
    try {
      return new url.URL(scriptUrl, baseUrl ?? undefined).href;
    } catch {
      throw new DOMException(
        `Failed to parse URL: ${scriptUrl}`,
        "SyntaxError",
      );
    }
  }) as string[];

  // A classic worker's main script has looser MIME type checks than any
  // imported scripts, so we use `loadedMainWorkerScript` to distinguish them.
  // TODO(andreubotella) Refactor worker creation so the main script isn't
  // loaded with `importScripts()`.
  // Each element is a `SyncFetchScript` (ToV8 struct).
  const scripts = op_worker_sync_fetch(parsedUrls, !loadedMainWorkerScript) as {
    url: string;
    script: string;
  }[];
  loadedMainWorkerScript = true;

  for (let i = 0; i < scripts.length; ++i) {
    const { url, script } = scripts[i]!;
    const err = core.evalContext(script, url)[1];
    if (err !== null) {
      throw err.thrown;
    }
  }
}

const opArgs = memoizeLazy(() => op_bootstrap_args());
const opPid = memoizeLazy(() => op_bootstrap_pid());
setNoColorFns(
  () => op_bootstrap_stdout_no_color(),
  () => op_bootstrap_stderr_no_color(),
);

function formatException(error: unknown) {
  if (
    isNativeError(error) ||
    ObjectPrototypeIsPrototypeOf(ErrorPrototype, error as object)
  ) {
    return null;
  } else if (typeof error == "string") {
    return `Uncaught ${inspectArgs(
      [quoteString(error, getDefaultInspectOptions())],
      {
        colors: !getStderrNoColor(),
      },
    )}`;
  } else {
    return `Uncaught ${inspectArgs([error], { colors: !getStderrNoColor() })}`;
  }
}

core.registerErrorClass("NotFound", errors.NotFound);
core.registerErrorClass("ConnectionRefused", errors.ConnectionRefused);
core.registerErrorClass("ConnectionReset", errors.ConnectionReset);
core.registerErrorClass("ConnectionAborted", errors.ConnectionAborted);
core.registerErrorClass("NotConnected", errors.NotConnected);
core.registerErrorClass("AddrInUse", errors.AddrInUse);
core.registerErrorClass("AddrNotAvailable", errors.AddrNotAvailable);
core.registerErrorClass("BrokenPipe", errors.BrokenPipe);
core.registerErrorClass("PermissionDenied", errors.PermissionDenied);
core.registerErrorClass("AlreadyExists", errors.AlreadyExists);
core.registerErrorClass("InvalidData", errors.InvalidData);
core.registerErrorClass("TimedOut", errors.TimedOut);
core.registerErrorClass("WouldBlock", errors.WouldBlock);
core.registerErrorClass("WriteZero", errors.WriteZero);
core.registerErrorClass("UnexpectedEof", errors.UnexpectedEof);
core.registerErrorClass("Http", errors.Http);
core.registerErrorClass("Busy", errors.Busy);
core.registerErrorClass("NotSupported", errors.NotSupported);
core.registerErrorClass("FilesystemLoop", errors.FilesystemLoop);
core.registerErrorClass("IsADirectory", errors.IsADirectory);
core.registerErrorClass("NetworkUnreachable", errors.NetworkUnreachable);
core.registerErrorClass("NotADirectory", errors.NotADirectory);
core.registerErrorBuilder(
  "DOMExceptionOperationError",
  function DOMExceptionOperationError(msg: string) {
    return new DOMException(msg, "OperationError");
  },
);
core.registerErrorBuilder(
  "DOMExceptionQuotaExceededError",
  function DOMExceptionQuotaExceededError(msg: string) {
    return new QuotaExceededError(msg);
  },
);
core.registerErrorBuilder(
  "DOMExceptionNotSupportedError",
  function DOMExceptionNotSupportedError(msg: string) {
    return new DOMException(msg, "NotSupportedError");
  },
);
core.registerErrorBuilder(
  "DOMExceptionNetworkError",
  function DOMExceptionNetworkError(msg: string) {
    return new DOMException(msg, "NetworkError");
  },
);
core.registerErrorBuilder(
  "DOMExceptionAbortError",
  function DOMExceptionAbortError(msg: string) {
    return new DOMException(msg, "AbortError");
  },
);
core.registerErrorBuilder(
  "DOMExceptionInvalidCharacterError",
  function DOMExceptionInvalidCharacterError(msg: string) {
    return new DOMException(msg, "InvalidCharacterError");
  },
);
core.registerErrorBuilder(
  "DOMExceptionDataError",
  function DOMExceptionDataError(msg: string) {
    return new DOMException(msg, "DataError");
  },
);
core.registerErrorBuilder(
  "DOMExceptionInvalidStateError",
  function DOMExceptionInvalidStateError(msg: string) {
    return new DOMException(msg, "InvalidStateError");
  },
);
core.registerErrorBuilder(
  "DOMExceptionSyntaxError",
  function DOMExceptionSyntaxError(msg: string) {
    return new DOMException(msg, "SyntaxError");
  },
);
core.registerErrorBuilder(
  "DOMExceptionIndexSizeError",
  function DOMExceptionIndexSizeError(msg: string) {
    return new DOMException(msg, "IndexSizeError");
  },
);
core.registerErrorBuilder(
  "DOMExceptionTypeMismatchError",
  function DOMExceptionTypeMismatchError(msg: string) {
    return new DOMException(msg, "TypeMismatchError");
  },
);
core.registerErrorBuilder(
  "DOMExceptionInvalidAccessError",
  function DOMExceptionInvalidAccessError(msg: string) {
    return new DOMException(msg, "InvalidAccessError");
  },
);

function runtimeStart(
  denoVersion: string,
  v8Version: string,
  tsVersion: string,
  target: string,
) {
  core.setWasmStreamingCallback(fetchMod.handleWasmStreaming);
  core.setReportExceptionCallback(event.reportException);
  op_set_format_exception_callback(formatException);
  version.setVersions(denoVersion, v8Version, tsVersion);
  core.setBuildInfo(target);
}

core.setUnhandledPromiseRejectionHandler(processUnhandledPromiseRejection);
core.setHandledPromiseRejectionHandler(processRejectionHandled);

// Notification that the core received an unhandled promise rejection that is about to
// terminate the runtime. If we can handle it, attempt to do so.
function processUnhandledPromiseRejection(
  promise: Promise<unknown>,
  reason: unknown,
) {
  const rejectionEvent = new event.PromiseRejectionEvent("unhandledrejection", {
    cancelable: true,
    promise,
    reason,
  });

  // Note that the handler may throw, causing a recursive "error" event
  globalThis_.dispatchEvent(rejectionEvent);

  // If event was not prevented (or "unhandledrejection" listeners didn't
  // throw) we will let Rust side handle it.
  if (rejectionEvent.defaultPrevented) {
    return true;
  }

  return false;
}

function processRejectionHandled(promise: Promise<unknown>, reason: unknown) {
  const rejectionHandledEvent = new event.PromiseRejectionEvent(
    "rejectionhandled",
    { promise, reason },
  );

  // Note that the handler may throw, causing a recursive "error" event
  globalThis_.dispatchEvent(rejectionHandledEvent);
}

function dispatchLoadEvent() {
  globalThis_.dispatchEvent(new event.Event("load"));
}

function dispatchBeforeUnloadEvent() {
  return globalThis_.dispatchEvent(
    new event.Event("beforeunload", { cancelable: true }),
  );
}

function dispatchUnloadEvent() {
  globalThis_.dispatchEvent(new event.Event("unload"));
}

let hasBootstrapped = false;
// Set up global properties shared by main and worker runtime.
core.defineGlobalProperties(globalThis, windowOrWorkerGlobalScope);

// Set up global properties shared by main and worker runtime that are exposed
// by unstable features if those are enabled.
function exposeUnstableFeaturesForWindowOrWorkerGlobalScope(
  unstableFeatures: number[],
) {
  const featureIds = ArrayPrototypeMap(
    ObjectKeys(unstableForWindowOrWorkerGlobalScope),
    (k) => k | 0,
  ) as number[];

  for (let i = 0; i <= featureIds.length; i++) {
    const featureId = featureIds[i]!;
    if (ArrayPrototypeIncludes(unstableFeatures, featureId)) {
      const props = (
        unstableForWindowOrWorkerGlobalScope as Record<number, object>
      )[featureId];
      core.defineGlobalProperties(globalThis, { ...props });
    }
  }
}

// NOTE(bartlomieju): remove all the ops that have already been imported using
// "virtual op module" (`ext:core/ops`).
const NOT_IMPORTED_OPS = [
  "op_base64_encode_from_buffer",
  "op_restore_test_permissions",
  "op_pledge_test_permissions",
  "op_set_exit_code",
];

function removeImportedOps() {
  const allOpNames = ObjectKeys(ops);
  for (let i = 0; i < allOpNames.length; i++) {
    const opName = allOpNames[i]!;
    if (!ArrayPrototypeIncludes(NOT_IMPORTED_OPS, opName)) {
      delete ops[opName];
    }
  }
}

// `Deno[Deno.internal]` is reachable from user code: hand it a frozen copy of
// the core object imported through `ext:core/mod.js`.
const userVisibleCoreDescriptors = getSafeOwnPropertyDescriptors(core);
const userVisibleCore = ObjectFreeze(
  ObjectDefineProperties({ __proto__: null }, userVisibleCoreDescriptors),
);
ObjectAssign(internals, { core: userVisibleCore });
const internalSymbol = Symbol("Deno.internal");
interface PermissionOptionsObject {
  env?: "inherit" | boolean | string[];
  ffi?: "inherit" | boolean | Array<string | url.URL>;
  import?: "inherit" | boolean | Array<string>;
  net?: "inherit" | boolean | string[];
  read?: "inherit" | boolean | Array<string | url.URL>;
  run?: "inherit" | boolean | Array<string | url.URL>;
  sys?: "inherit" | boolean | string[];
  write?: "inherit" | boolean | Array<string | url.URL>;
}

type PermissionOptions = "inherit" | "none" | PermissionOptionsObject;

interface TestSnapshotOptions<T = unknown> {
  dir?: string;
  path?: string;
  name?: string;
  msg?: string;
  serializer?: (actual: T) => string;
}

interface TestContext {
  name: string;
  origin: string;
  parent?: TestContext;
  step(definition: TestStepDefinition): Promise<boolean>;
  step(
    name: string,
    fn: (t: TestContext) => void | Promise<void>,
  ): Promise<boolean>;
  step(fn: (t: TestContext) => void | Promise<void>): Promise<boolean>;
  assertSnapshot<T>(actual: T, options?: TestSnapshotOptions<T>): Promise<void>;
  assertSnapshot<T>(actual: T, message?: string): Promise<void>;
}

interface TestStepDefinition {
  fn: (t: TestContext) => void | Promise<void>;
  name: string;
  ignore?: boolean;
  sanitizeOps?: boolean;
  sanitizeResources?: boolean;
  sanitizeExit?: boolean;
}

interface TestDefinition {
  fn: (t: TestContext) => void | Promise<void>;
  name: string;
  ignore?: boolean;
  only?: boolean;
  sanitizeOps?: boolean;
  sanitizeResources?: boolean;
  sanitizeExit?: boolean;
  permissions?: PermissionOptions;
  timeout?: number;
  retry?: number;
  repeats?: number;
}

interface DenoTest {
  (t: TestDefinition): void;
  (name: string, fn: (t: TestContext) => void | Promise<void>): void;
  (fn: (t: TestContext) => void | Promise<void>): void;
  (
    name: string,
    options: Omit<TestDefinition, "fn" | "name">,
    fn: (t: TestContext) => void | Promise<void>,
  ): void;
  (
    options: Omit<TestDefinition, "fn" | "name">,
    fn: (t: TestContext) => void | Promise<void>,
  ): void;
  (
    options: Omit<TestDefinition, "fn">,
    fn: (t: TestContext) => void | Promise<void>,
  ): void;
  each: TestEach;
  ignore: TestIgnore;
  only: TestOnly;
  beforeAll(fn: () => void | Promise<void>): void;
  beforeEach(fn: () => void | Promise<void>): void;
  afterEach(fn: () => void | Promise<void>): void;
  afterAll(fn: () => void | Promise<void>): void;
  sanitizer(options: { ops?: boolean; resources?: boolean }): void;
}

interface TestEach {
  <const T extends readonly unknown[]>(
    cases: readonly T[],
  ): {
    (name: string, fn: (...args: [...T]) => void | Promise<void>): void;
    (
      name: string,
      options: Omit<TestDefinition, "fn" | "name">,
      fn: (...args: [...T]) => void | Promise<void>,
    ): void;
  };
  <const T>(cases: readonly T[]): {
    (
      name: string,
      fn: (value: T, t: TestContext) => void | Promise<void>,
    ): void;
    (
      name: string,
      options: Omit<TestDefinition, "fn" | "name">,
      fn: (value: T, t: TestContext) => void | Promise<void>,
    ): void;
  };
}

interface TestIgnore {
  (t: Omit<TestDefinition, "ignore">): void;
  (name: string, fn: (t: TestContext) => void | Promise<void>): void;
  (fn: (t: TestContext) => void | Promise<void>): void;
  (
    name: string,
    options: Omit<TestDefinition, "fn" | "name" | "ignore">,
    fn: (t: TestContext) => void | Promise<void>,
  ): void;
  (
    options: Omit<TestDefinition, "fn" | "name" | "ignore">,
    fn: (t: TestContext) => void | Promise<void>,
  ): void;
  (
    options: Omit<TestDefinition, "fn" | "ignore">,
    fn: (t: TestContext) => void | Promise<void>,
  ): void;
  each: TestEach;
}

interface TestOnly {
  (t: Omit<TestDefinition, "only">): void;
  (name: string, fn: (t: TestContext) => void | Promise<void>): void;
  (fn: (t: TestContext) => void | Promise<void>): void;
  (
    name: string,
    options: Omit<TestDefinition, "fn" | "name" | "only">,
    fn: (t: TestContext) => void | Promise<void>,
  ): void;
  (
    options: Omit<TestDefinition, "fn" | "name" | "only">,
    fn: (t: TestContext) => void | Promise<void>,
  ): void;
  (
    options: Omit<TestDefinition, "fn" | "only">,
    fn: (t: TestContext) => void | Promise<void>,
  ): void;
  each: TestEach;
}

interface BenchContext {
  name: string;
  origin: string;
  start(): void;
  end(): void;
}

interface BenchDefinition {
  fn: (b: BenchContext) => void | Promise<void>;
  name: string;
  ignore?: boolean;
  group?: string;
  baseline?: boolean;
  only?: boolean;
  n?: number;
  warmup?: number;
  sanitizeExit?: boolean;
  permissions?: PermissionOptions;
}

interface DenoBench {
  (b: BenchDefinition): void;
  (name: string, fn: (b: BenchContext) => void | Promise<void>): void;
  (fn: (b: BenchContext) => void | Promise<void>): void;
  (
    name: string,
    options: Omit<BenchDefinition, "fn" | "name">,
    fn: (b: BenchContext) => void | Promise<void>,
  ): void;
  (
    options: Omit<BenchDefinition, "fn">,
    fn: (b: BenchContext) => void | Promise<void>,
  ): void;
  (
    options: Omit<BenchDefinition, "fn" | "name">,
    fn: (b: BenchContext) => void | Promise<void>,
  ): void;
}

// `Deno.test` and its sub-methods are no-ops outside of `deno test`, kept for
// compatibility so they don't error under `deno run`. Mirrors the surface of
// the real `Deno.test` defined in cli/js/40_test.js.
function noopTest(..._args: unknown[]): void {}
noopTest.ignore = (..._args: unknown[]): void => {};
noopTest.only = (..._args: unknown[]): void => {};
noopTest.beforeAll = (..._args: unknown[]): void => {};
noopTest.beforeEach = (..._args: unknown[]): void => {};
noopTest.afterEach = (..._args: unknown[]): void => {};
noopTest.afterAll = (..._args: unknown[]): void => {};
noopTest.sanitizer = (..._args: unknown[]): void => {};
const noopTestEach = () => () => {};
noopTest.each = noopTestEach;
(noopTest.only as unknown as { each: unknown }).each = noopTestEach;
(noopTest.ignore as unknown as { each: unknown }).each = noopTestEach;
// Build finalDenoNs without spreading denoNs: spread invokes every getter.
// Use ObjectDefineProperties + getOwnPropertyDescriptors to preserve the
// descriptors.
const finalDenoNs = ObjectDefineProperties(
  {
    internal: internalSymbol,
    [internalSymbol]: internals,
    // Deno.test and Deno.bench are noops here, but kept for compatibility;
    // so that they don't cause errors when used outside of
    // `deno test`/`deno bench` contexts.
    test: noopTest as unknown as DenoTest,
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion -- the assertion gives `Deno.bench` its public overloaded type
    bench: ((..._args: unknown[]): void => {}) as DenoBench,
  },
  getSafeOwnPropertyDescriptors(denoNs),
);

ObjectDefineProperties(finalDenoNs, {
  pid: core.propGetterOnly(opPid),
  // `ppid` should not be memoized.
  // https://github.com/denoland/deno/issues/23004
  ppid: core.propGetterOnly(() => op_ppid()),
  noColor: core.propGetterOnly(() => op_bootstrap_no_color()),
  args: core.propGetterOnly(opArgs),
  mainModule: core.propGetterOnly(() => op_main_module()),
  exitCode: {
    __proto__: null,
    get() {
      return os.getExitCode();
    },
    set(value) {
      os.setExitCode(value);
    },
  },
});

const { tsVersion, v8Version, target } = op_snapshot_options() as {
  tsVersion: string;
  v8Version: string;
  target: string;
};

let protoSetRecorded = false;
let protoGetRecorded = false;

// By default Deno disables the `Object.prototype.__proto__` accessor for
// security reasons (it enables prototype pollution), see
// https://tc39.es/ecma262/#sec-get-object.prototype.__proto__
//
// Historically this was done with `delete Object.prototype.__proto__`, which
// makes `obj.__proto__` reads return `undefined` and writes silently create a
// useless own property. Making the accessor *throw* instead would surface those
// silent bugs, but it broke real packages such as Playwright (see
// denoland/deno#34730 / #34772), so we keep the silent behavior.
//
// Instead of deleting we install an accessor that reproduces the deleted
// semantics exactly (read -> `undefined`, write -> own data property, prototype
// unchanged) but additionally records the first read and the first write. When
// the program later crashes, the uncaught-error formatter (runtime/fmt_errors.rs)
// reads those flags and suggests `--unstable-unsafe-proto`. A write surfaces
// downstream so any later crash triggers the nudge; a read crashes at the
// access site, so the formatter additionally requires `__proto__` on the
// failing line before nudging. The `__proto__` key in object literals (e.g.
// `{ __proto__: null }`) is separate syntax and is unaffected.
function disableProtoAccessor() {
  ObjectDefineProperty(ObjectPrototype, "__proto__", {
    __proto__: null,
    configurable: true,
    enumerable: false,
    // Distinct getter/setter function objects: the native accessor uses
    // separate functions and WPT asserts accessor get/set are unique.
    get: function __proto__() {
      if (!protoGetRecorded) {
        protoGetRecorded = true;
        op_proto_get_attempted();
      }
      return undefined;
    },
    set: function __proto__(value) {
      if (!protoSetRecorded) {
        protoSetRecorded = true;
        op_proto_set_attempted();
      }
      // Reproduce the previous `delete` behavior: a bare assignment created a
      // normal own data property. Skip non-extensible receivers, where that
      // assignment was a silent no-op in sloppy mode (and a throw in strict
      // mode); keeping it silent here matches the "stay silent" goal above.
      if (ObjectIsExtensible(this)) {
        ObjectDefineProperty(this, "__proto__", {
          __proto__: null,
          value,
          writable: true,
          enumerable: true,
          configurable: true,
        });
      }
    },
  });
}

function bootstrapMainRuntime(
  runtimeOptions: RuntimeOptions | undefined,
  warmup = false,
) {
  if (!warmup) {
    if (hasBootstrapped) {
      throw new Error("Worker runtime already bootstrapped");
    }

    const {
      0: denoVersion,
      1: location_,
      2: unstableFeatures,
      8: standalone,
    } = runtimeOptions!;

    (denoNs.build as unknown as { standalone: unknown }).standalone =
      standalone;

    removeImportedOps();

    performance.setTimeOrigin();
    globalThis_ = globalScope;

    // `DOMMatrix` CSS <transform-list> parsing is exposed on Window only.
    geometry.installCssParserFeatures();

    // Remove bootstrapping data from the global scope.
    delete (globalThis as unknown as { __bootstrap?: unknown }).__bootstrap;
    delete globalScope.bootstrap;
    hasBootstrapped = true;

    // If the `--location` flag isn't set, make `globalThis.location` `undefined` and
    // writable, so that they can mock it themselves if they like. If the flag was
    // set, define `globalThis.location`, using the provided value.
    if (location_ == null) {
      (mainRuntimeGlobalProperties as Record<string, unknown>).location = {
        writable: true,
        configurable: true,
      };
    } else {
      location.setLocationHref(location_);
    }

    core.defineGlobalProperties(globalThis, mainRuntimeGlobalProperties);
    ObjectDefineProperties(globalThis, {
      // TODO(bartlomieju): in the future we might want to change the
      // behavior of setting `name` to actually update the process name.
      // Empty string matches what browsers do.
      name: core.propWritable(""),
      close: core.propWritable(windowClose),
      closed: core.propGetterOnly(() => windowIsClosing),
    });
    exposeUnstableFeaturesForWindowOrWorkerGlobalScope(unstableFeatures);
    ObjectSetPrototypeOf(globalThis, Window.prototype);

    // Wrap the console unconditionally (like the worker bootstrap does)
    // rather than only under --inspect*: the inspector can also be
    // activated later at runtime (node:inspector open(), SIGUSR1), and
    // without the wrap those sessions never receive
    // Runtime.consoleAPICalled events.
    core.wrapConsole(globalThis.console, core.v8Console);

    event.defineEventHandler(globalThis, "error");
    event.defineEventHandler(globalThis, "load");
    event.defineEventHandler(globalThis, "beforeunload");
    event.defineEventHandler(globalThis, "unload");

    runtimeStart(denoVersion, v8Version, tsVersion, target);

    for (let i = 0; i <= unstableFeatures.length; i++) {
      const id = unstableFeatures[i]!;
      const unstable = denoNsUnstableById[id];
      if (unstable) {
        ObjectDefineProperties(
          finalDenoNs,
          getSafeOwnPropertyDescriptors(unstable),
        );
      }
    }

    if (!ArrayPrototypeIncludes(unstableFeatures, unstableIds.unsafeProto)) {
      disableProtoAccessor();
    }

    // Setup `Deno` global - we're actually overriding already existing global
    // `Deno` with `Deno` namespace from "./deno.ts".
    ObjectDefineProperty(globalThis, "Deno", core.propReadOnly(finalDenoNs));
  } else {
    // Warmup
  }
}

function bootstrapWorkerRuntime(
  runtimeOptions: RuntimeOptions | undefined,
  name: string | undefined,
  internalName: string | undefined,
  warmup = false,
) {
  if (!warmup) {
    if (hasBootstrapped) {
      throw new Error("Worker runtime already bootstrapped");
    }

    const {
      0: denoVersion,
      1: location_,
      2: unstableFeatures,
      4: enableTestingFeaturesFlag,
      8: standalone,
    } = runtimeOptions!;

    (denoNs.build as unknown as { standalone: unknown }).standalone =
      standalone;

    closeOnIdle = runtimeOptions![7];

    removeImportedOps();

    performance.setTimeOrigin();
    globalThis_ = globalScope;

    // Remove bootstrapping data from the global scope.
    delete (globalThis as unknown as { __bootstrap?: unknown }).__bootstrap;
    delete globalScope.bootstrap;
    hasBootstrapped = true;

    ObjectDefineProperties(globalThis, workerRuntimeGlobalProperties);
    ObjectDefineProperties(globalThis, {
      name: core.propWritable(name),
      // TODO(bartlomieju): should be readonly?
      close: core.propNonEnumerable(workerClose),
      postMessage: core.propWritable(postMessage),
    });
    if (enableTestingFeaturesFlag) {
      ObjectDefineProperty(
        globalThis,
        "importScripts",
        core.propWritable(importScripts),
      );
    }
    exposeUnstableFeaturesForWindowOrWorkerGlobalScope(unstableFeatures);
    ObjectSetPrototypeOf(globalThis, DedicatedWorkerGlobalScope.prototype);

    core.wrapConsole(globalThis.console, core.v8Console);

    event.defineEventHandler(globalThis, "message");
    event.defineEventHandler(globalThis, "error", undefined, true);

    // `Deno.exit()` closes the worker using the internal worker close
    // operation. Setting an exit code using an op in worker context is a no-op.
    os.setExitHandler((_exitCode: number) => {
      workerClose();
    });

    (runtimeStart as (...args: unknown[]) => void)(
      denoVersion,
      v8Version,
      tsVersion,
      target,
      internalName ?? name,
    );

    location.setLocationHref(location_ as string);

    globalScope.pollForMessages = pollForMessages;
    globalScope.hasMessageEventListener = hasMessageEventListener;

    for (let i = 0; i <= unstableFeatures.length; i++) {
      const id = unstableFeatures[i]!;
      const unstable = denoNsUnstableById[id];
      if (unstable) {
        ObjectDefineProperties(
          finalDenoNs,
          getSafeOwnPropertyDescriptors(unstable),
        );
      }
    }

    // Not available in workers
    delete (finalDenoNs as { mainModule?: unknown }).mainModule;

    if (!ArrayPrototypeIncludes(unstableFeatures, unstableIds.unsafeProto)) {
      disableProtoAccessor();
    }

    // Setup `Deno` global - we're actually overriding already existing global
    // `Deno` with `Deno` namespace from "./deno.ts".
    ObjectDefineProperty(globalThis, "Deno", core.propReadOnly(finalDenoNs));
  } else {
    // Warmup
    return;
  }
}

globalScope.bootstrap = {
  mainRuntime: bootstrapMainRuntime,
  workerRuntime: bootstrapWorkerRuntime,
  dispatchLoadEvent,
  dispatchUnloadEvent,
  dispatchBeforeUnloadEvent,
};

event.setEventTargetData(globalThis);
event.saveGlobalThisReference(globalThis);
event.defineEventHandler(globalThis, "unhandledrejection");

// Nothing listens to this, but it warms up the code paths for event dispatch
new event.EventTarget().dispatchEvent(new event.Event("warmup"));

removeImportedOps();

// Run the warmup path through the runtime/worker bootstrap functions
bootstrapMainRuntime(undefined, true);
bootstrapWorkerRuntime(undefined, undefined, undefined, true);
