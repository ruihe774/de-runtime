// Copyright 2018-2026 the Deno authors. MIT license.

import { core, primordials } from "ext:core/mod.js";
import {
  op_create_worker,
  op_host_post_message,
  op_host_post_message_raw,
  op_host_recv_ctrl,
  op_host_recv_message,
  op_host_recv_message_sync,
  op_host_terminate_worker,
} from "ext:core/ops";
const {
  ArrayPrototypeFilter,
  ArrayPrototypeJoin,
  Error,
  JSONStringify,
  ObjectFreeze,
  ObjectPrototypeIsPrototypeOf,
  ObjectSetPrototypeOf,
  Promise,
  queueMicrotask,
  String,
  StringPrototypeStartsWith,
  Symbol,
  SymbolFor,
  SymbolIterator,
  SymbolToStringTag,
} = primordials;

// A destructured primordial is a plain `symbol`, so a member named by it would
// be a symbol index signature; this key is a unique symbol.
declare const toStringTagSym: unique symbol;
const ToStringTagKey: typeof toStringTagSym =
  SymbolToStringTag as unknown as typeof toStringTagSym;

const EMPTY_OPTIONS = ObjectFreeze(ObjectSetPrototypeOf({}, null));

// `node:worker_threads` options that web workers ignore.
const UNSUPPORTED_WORKER_OPTIONS = [
  "argv",
  "env",
  "eval",
  "execArgv",
  "stdin",
  "stdout",
  "stderr",
  "trackUnmanagedFds",
  "resourceLimits",
  "workerData",
];

import * as webidl from "ext:deno_webidl/00_webidl.js";
import { createFilteredInspectProxy } from "ext:deno_web/00_inspect_proxy.js";
import { URL } from "ext:deno_web/00_url.js";
import { getLocationHref } from "ext:deno_web/12_location.js";
import { serializePermissions } from "ext:runtime/10_permissions.js";
import { log } from "ext:runtime/06_util.js";
import {
  defineEventHandler,
  ErrorEvent,
  EventTarget,
  MessageEvent,
  setIsTrusted,
} from "ext:deno_web/02_event.js";
import {
  deserializeJsMessageData,
  type JsMessageData,
  type RecvMessageData,
  type StructuredSerializeOptions,
  MessagePortPrototype,
  serializeJsMessageData,
  serializeMessageData,
} from "ext:deno_web/13_message_port.js";
import { DOMException } from "ext:deno_web/01_dom_exception.js";

function createWorker(
  specifier: string,
  hasSourceCode: boolean,
  sourceCode: string,
  permissions: unknown,
  name: string | undefined,
  workerType: string,
  closeOnIdle: boolean,
) {
  // The op returns the new worker's id (`WorkerId`, a u32).
  return op_create_worker({
    hasSourceCode,
    name,
    permissions: serializePermissions(permissions),
    sourceCode,
    specifier,
    workerType,
    closeOnIdle,
  }) as number;
}

function hostTerminateWorker(id: number) {
  op_host_terminate_worker(id);
}

function hostPostMessage(id: number, data: unknown) {
  op_host_post_message(id, data);
}

interface WorkerError {
  message: string;
  lineNumber?: number;
  columnNumber?: number;
  fileName?: string;
}

// `WorkerControlEvent` of runtime/web_worker.rs, serialized as `(type_id, value)`:
// 1 is `TerminalError` (the error), 3 is `Close` (the exit code). 2 (a
// non-terminal error) is handled but the host never sends it.
type WorkerControlEvent = [1, WorkerError] | [2, WorkerError] | [3, number];

function hostRecvCtrl(id: number) {
  return op_host_recv_ctrl(id) as Promise<WorkerControlEvent>;
}

function hostRecvMessage(id: number) {
  return op_host_recv_message(id) as Promise<RecvMessageData | null>;
}

declare const privateWorkerRefSym: unique symbol;
const privateWorkerRef: typeof privateWorkerRefSym =
  Symbol() as unknown as typeof privateWorkerRefSym;

interface WorkerOptions {
  /** The kind of script: a classic script or an ES module. */
  type?: "classic" | "module";
  /** A name for the worker, for debugging. */
  name?: string;
  /** Deno-specific options. */
  deno?: {
    /**
     * The permissions of the worker: `"inherit"` (the default) takes those of
     * the creating thread, `"none"` has none, or a set of permission
     * descriptors (a worker cannot get more than its parent has).
     */
    permissions?: "inherit" | "none" | Record<string, unknown>;
  };
}

class Worker extends EventTarget {
  #id = 0;
  #name: string | undefined = "";
  #refCount = 1;
  #messagePromise: Promise<RecvMessageData | null> | undefined = undefined;
  #controlPromise: Promise<WorkerControlEvent> | undefined = undefined;

  // "RUNNING" | "CLOSED" | "TERMINATED"
  // "TERMINATED" means that any controls or messages received will be
  // discarded. "CLOSED" means that we have received a control
  // indicating that the worker is no longer running, but there might
  // still be messages left to receive.
  #status: string = "RUNNING";

  constructor(
    rawSpecifier: string | URL,
    options: WorkerOptions = EMPTY_OPTIONS,
  ) {
    super();
    let specifier = String(rawSpecifier);
    const { deno, name, type = "classic" } = options;

    const workerType = webidl.converters["WorkerType"](type);

    const unsupported = ArrayPrototypeFilter(
      UNSUPPORTED_WORKER_OPTIONS,
      (key) => (options as Record<string, unknown>)[key] !== undefined,
    );
    if (unsupported.length > 0) {
      core.print(
        `Warning: ${ArrayPrototypeJoin(
          unsupported,
          ", ",
        )} option(s) are not supported for web Workers and will be ignored.\n`,
        true,
      );
    }

    if (
      StringPrototypeStartsWith(specifier, "./") ||
      StringPrototypeStartsWith(specifier, "../") ||
      StringPrototypeStartsWith(specifier, "/") ||
      workerType === "classic"
    ) {
      const baseUrl = getLocationHref();
      if (baseUrl != null) {
        specifier = new URL(specifier, baseUrl).href;
      }
    }

    this.#name = name;
    let hasSourceCode, sourceCode;
    if (workerType === "classic") {
      hasSourceCode = true;
      sourceCode = `importScripts(${JSONStringify(specifier)});`;
    } else {
      hasSourceCode = false;
      sourceCode = "";
    }

    const id = createWorker(
      specifier,
      hasSourceCode,
      sourceCode,
      deno?.permissions,
      this.#name,
      workerType,
      false,
    );
    this.#id = id;
    void this.#pollControl();
    void this.#pollMessages();
  }

  [privateWorkerRef](ref: boolean) {
    if (ref) {
      this.#refCount++;
    } else {
      this.#refCount--;
    }

    if (!ref && this.#refCount == 0) {
      if (this.#controlPromise) {
        core.unrefOpPromise(this.#controlPromise);
      }
      if (this.#messagePromise) {
        core.unrefOpPromise(this.#messagePromise);
      }
    } else if (ref && this.#refCount == 1) {
      if (this.#controlPromise) {
        core.refOpPromise(this.#controlPromise);
      }
      if (this.#messagePromise) {
        core.refOpPromise(this.#messagePromise);
      }
    }
  }

  #handleError(e: WorkerError) {
    const event = new ErrorEvent("error", {
      cancelable: true,
      message: e.message,
      lineno: e.lineNumber ? e.lineNumber : undefined,
      colno: e.columnNumber ? e.columnNumber : undefined,
      filename: e.fileName,
      error: null,
    });

    this.dispatchEvent(event);
    // Don't bubble error event to window for loader errors (`!e.fileName`).
    // TODO(nayeemrmn): It's not correct to use `e.fileName` to detect user
    // errors. It won't be there for non-awaited async ops for example.
    if (e.fileName && !event.defaultPrevented) {
      (globalThis as unknown as EventTarget).dispatchEvent(event);
    }

    return event.defaultPrevented;
  }

  #pollControl = async () => {
    while (this.#status === "RUNNING") {
      const controlPromise = hostRecvCtrl(this.#id);
      this.#controlPromise = controlPromise;
      if (this.#refCount < 1) {
        core.unrefOpPromise(controlPromise);
      }
      const { 0: type, 1: data } = await controlPromise;

      // If terminate was called then we ignore all messages
      if ((this.#status as string) === "TERMINATED") {
        return;
      }

      switch (type) {
        case 1: {
          // TerminalError
          this.#status = "CLOSED";
          if (!this.#handleError(data)) {
            throw new Error("Unhandled error in child worker.");
          }
          break;
        }
        case 2: {
          // Error
          if (!this.#handleError(data)) {
            throw new Error("Unhandled error in child worker.");
          }
          break;
        }
        case 3: {
          // Close
          log(`Host got "close" message from worker: ${this.#name}`);
          this.#status = "CLOSED";
          return;
        }
        default: {
          throw new Error(`Unknown worker event: "${type}"`);
        }
      }
    }
  };

  #dispatchWorkerMessage(data: RecvMessageData): boolean {
    let message: unknown, transferables: readonly unknown[];
    try {
      const v = deserializeJsMessageData(data);
      message = v[0];
      transferables = v[1];
    } catch (err) {
      const event = new MessageEvent("messageerror", {
        cancelable: false,
        data: err,
      });
      setIsTrusted(event, true);
      this.dispatchEvent(event);
      return false;
    }
    const event = new MessageEvent("message", {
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
              ObjectPrototypeIsPrototypeOf(MessagePortPrototype, t),
            ),
    });
    setIsTrusted(event, true);
    this.dispatchEvent(event);
    return true;
  }

  #pollMessages = async () => {
    while (this.#status !== "TERMINATED") {
      const messagePromise = hostRecvMessage(this.#id);
      this.#messagePromise = messagePromise;
      if (this.#refCount < 1) {
        core.unrefOpPromise(messagePromise);
      }
      const data = await messagePromise;
      if (this.#status === "TERMINATED" || data === null) {
        return;
      }
      if (!this.#dispatchWorkerMessage(data)) return;
      // Drain messages already queued on the host side instead of taking the
      // async op + Promise path for each, mirroring the worker global
      // (99_main.js) and node:worker_threads receive loops. The whole burst is
      // processed within this event-loop turn; the batch limit prevents
      // starving the event loop under a sustained flood.
      for (let i = 0; i < 1000 && this.#status !== "TERMINATED"; i++) {
        const syncData = op_host_recv_message_sync(
          this.#id,
        ) as JsMessageData | null;
        if (syncData === null) break;
        // Each message dispatch is its own task. Yield a microtask before
        // delivering this already-dequeued message so a handler that re-armed
        // itself in a microtask after the previous dispatch (e.g. reassigning
        // `onmessage` inside a `.then`, as WPT
        // workers/Worker-structure-message.html does) is installed first --
        // otherwise the message reaches the stale handler and is lost. A
        // synchronous checkpoint can't help here: V8 won't run microtasks
        // reentrantly while we are already inside one.
        await new Promise<void>((resolve) => queueMicrotask(() => resolve()));
        if (this.#status === "TERMINATED") return;
        if (!this.#dispatchWorkerMessage(syncData)) return;
      }
    }
  };

  postMessage(message: unknown, transfer: object[]): void;
  postMessage(message: unknown, options?: StructuredSerializeOptions): void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- an unconverted sequence or options bag, narrowed by webidl.type below
  postMessage(message: unknown, transferOrOptions: any = undefined): void {
    const prefix = "Failed to execute 'postMessage' on 'MessagePort'";
    webidl.requiredArguments(arguments.length, 1, prefix);
    if (this.#status !== "RUNNING") return;
    // Fast path: no transferables
    if (
      transferOrOptions === undefined ||
      transferOrOptions === null ||
      arguments.length <= 1
    ) {
      op_host_post_message_raw(
        this.#id,
        serializeMessageData(message, (err: string) => {
          throw new DOMException(err, "DataCloneError");
        }),
      );
      return;
    }
    message = webidl.converters.any(message);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- transfer items are arbitrary transferable objects
    let options: { transfer: any };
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
    const data = serializeJsMessageData(message, transfer);
    hostPostMessage(this.#id, data);
  }

  terminate() {
    if (this.#status !== "TERMINATED") {
      this.#status = "TERMINATED";
      hostTerminateWorker(this.#id);
    }
  }

  [SymbolFor("Deno.privateCustomInspect")](
    inspect: (value: unknown, options?: unknown) => string,
    inspectOptions: unknown,
  ) {
    return inspect(
      createFilteredInspectProxy({
        object: this,
        evaluate: ObjectPrototypeIsPrototypeOf(WorkerPrototype, this),
        keys: ["onerror", "onmessage", "onmessageerror"],
      }),
      inspectOptions,
    );
  }

  [ToStringTagKey] = "Worker";
}

const WorkerPrototype = Worker.prototype;

defineEventHandler(Worker.prototype, "error");
defineEventHandler(Worker.prototype, "message");
defineEventHandler(Worker.prototype, "messageerror");

webidl.converters["WorkerType"] = webidl.createEnumConverter("WorkerType", [
  "classic",
  "module",
]);

export { Worker };
