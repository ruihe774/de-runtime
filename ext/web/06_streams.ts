// Copyright 2018-2026 the Deno authors. MIT license.

// @ts-check

import { core, internals, primordials } from "ext:core/mod.js";
import {
  op_pipe,
  op_read_all,
  op_readable_stream_resource_allocate,
  op_readable_stream_resource_allocate_sized,
  op_readable_stream_resource_await_close,
  op_readable_stream_resource_close,
  op_readable_stream_resource_get_sink,
  op_readable_stream_resource_write_buf,
  op_readable_stream_resource_write_error,
  op_readable_stream_resource_write_sync,
} from "ext:core/ops";
const { isAnyArrayBuffer, isArrayBuffer, isSharedArrayBuffer, isTypedArray } =
  core;
const {
  ArrayBuffer,
  ArrayBufferIsView,
  ArrayBufferPrototypeGetByteLength,
  ArrayBufferPrototypeSlice,
  ArrayPrototypeMap,
  ArrayPrototypePush,
  BigInt64Array,
  BigUint64Array,
  DataView,
  DataViewPrototypeGetBuffer,
  DataViewPrototypeGetByteLength,
  DataViewPrototypeGetByteOffset,
  Float32Array,
  Float64Array,
  Int16Array,
  Int32Array,
  Int8Array,
  MathMin,
  NumberIsInteger,
  NumberIsNaN,
  ObjectCreate,
  ObjectDefineProperty,
  ObjectGetPrototypeOf,
  ObjectPrototypeIsPrototypeOf,
  ObjectSetPrototypeOf,
  Promise,
  PromisePrototypeCatch,
  PromisePrototypeThen,
  PromiseReject,
  PromiseResolve,
  RangeError,
  ReflectApply,
  ReflectHas,
  SafeFinalizationRegistry,
  SafePromiseAll,
  SafeWeakMap,
  SharedArrayBufferPrototypeGetByteLength,
  SharedArrayBufferPrototypeSlice,
  String,
  Symbol,
  SymbolAsyncIterator,
  SymbolFor,
  TypeError,
  TypedArrayPrototypeGetBuffer,
  TypedArrayPrototypeGetByteLength,
  TypedArrayPrototypeGetByteOffset,
  TypedArrayPrototypeGetLength,
  TypedArrayPrototypeGetSymbolToStringTag,
  TypedArrayPrototypeSet,
  TypedArrayPrototypeSlice,
  Uint16Array,
  Uint32Array,
  Uint8Array,
  Uint8ClampedArray,
  WeakMapPrototypeGet,
  WeakMapPrototypeHas,
  WeakMapPrototypeSet,
  queueMicrotask,
} = primordials;
// Not yet in the primordials type declarations.
const {
  ArrayBufferPrototypeGetDetached,
  ArrayBufferPrototypeTransferToFixedLength,
  AsyncGeneratorPrototype,
  PromiseWithResolvers,
} = primordials;

import * as webidl from "ext:deno_webidl/00_webidl.js";
import { structuredClone } from "ext:deno_web/02_structured_clone.js";
import {
  AbortSignalPrototype,
  add,
  newSignal,
  remove,
  signalAbort,
} from "ext:deno_web/03_abort_signal.js";

import { createFilteredInspectProxy } from "ext:deno_web/00_inspect_proxy.js";
import {
  assert,
  AssertionError,
  bufferSourceAsUint8Array,
  bufferSourceByteLength,
} from "ext:deno_web/00_infra.js";
import type { AbortSignal } from "ext:deno_web/03_abort_signal.js";
import type { Event } from "ext:deno_web/02_event.js";
import type { MessagePort } from "ext:deno_web/13_message_port.js";

// Types that the sources used to declare in JSDoc only.
type QueuingStrategy<T = unknown> = {
  highWaterMark?: number;
  size?: (chunk: T) => number;
};
type UnderlyingSource = {
  start?: (controller: never) => unknown;
  pull?: (controller: never) => unknown;
  cancel?: (reason?: unknown) => unknown;
  type?: "bytes";
  autoAllocateChunkSize?: number;
};
type UnderlyingSink<W = unknown> = {
  start?: (controller: WritableStreamDefaultController<W>) => unknown;
  write?: (chunk: W, controller: WritableStreamDefaultController<W>) => unknown;
  close?: () => unknown;
  abort?: (reason?: unknown) => unknown;
  type?: undefined;
};
type Transformer<I = unknown, O = unknown> = {
  start?: (controller: TransformStreamDefaultController<O>) => unknown;
  transform?: (
    chunk: I,
    controller: TransformStreamDefaultController<O>,
  ) => unknown;
  flush?: (controller: TransformStreamDefaultController<O>) => unknown;
  cancel?: (reason?: unknown) => unknown;
  readableType?: undefined;
  writableType?: undefined;
};
type PipeOptions = {
  preventClose: boolean;
  preventAbort: boolean;
  preventCancel: boolean;
  signal?: AbortSignal | undefined;
};
type ReadableStreamGetReaderOptions = { mode?: "byob" };
type ReadableStreamIteratorOptions = { preventCancel: boolean };
type ReadableStreamBYOBReaderReadOptions = { min: number };
type ReadableStreamReadResult<R> =
  | { done: false; value: R }
  | {
      done: true;
      value: undefined;
    };
type ReadableStreamBYOBReadResult =
  | { done: false; value: ArrayBufferView }
  | {
      done: true;
      value: ArrayBufferView | undefined;
    };
interface ReadRequest<R = unknown> {
  chunkSteps(chunk: R): void;
  closeSteps(): void;
  errorSteps(e: unknown): void;
}
interface ReadIntoRequest {
  chunkSteps(chunk: ArrayBufferView): void;
  closeSteps(chunk: ArrayBufferView | undefined): void;
  errorSteps(e: unknown): void;
}
interface PullIntoDescriptor {
  buffer: ArrayBufferLike;
  bufferByteLength: number;
  byteOffset: number;
  byteLength: number;
  bytesFilled: number;
  minimumFill: number;
  elementSize: number;
  viewConstructor: ViewConstructor;
  readerType: "default" | "byob" | "none";
}
// The constructor of a typed array or of DataView.
type ViewConstructor = (new (
  buffer: ArrayBufferLike,
  byteOffset: number,
  length: number,
) => ArrayBufferView) & { readonly BYTES_PER_ELEMENT?: number };

interface ReadableByteStreamQueueEntry {
  buffer: ArrayBufferLike;
  byteOffset: number;
  byteLength: number;
}
interface PendingAbortRequest {
  deferred: Deferred<void>;
  reason: unknown;
  wasAlreadyErroring: boolean;
}
type ByteStream = ReadableStream & {
  [_controller]: ReadableByteStreamController;
};
type ResourceOwner = { active: boolean; onClose: (() => void) | undefined };
type ResourceBacking = {
  rid: number;
  autoClose: boolean;
  owner: ResourceOwner | undefined;
};
type ReadableStreamGenericReader =
  ReadableStreamDefaultReader | ReadableStreamBYOBReader;

class Deferred<T = unknown> {
  #promise: Promise<T>;
  #reject!: (reason?: unknown) => void;
  #resolve!: (value: T | PromiseLike<T>) => void;
  #state: "pending" | "fulfilled" = "pending";

  constructor() {
    this.#promise = new Promise((resolve, reject) => {
      this.#resolve = resolve;
      this.#reject = reject;
    });
  }

  /** @returns {Promise<T>} */
  get promise(): Promise<T> {
    return this.#promise;
  }

  /** @returns {"pending" | "fulfilled"} */
  get state(): "pending" | "fulfilled" {
    return this.#state;
  }

  /** @param {any=} reason */
  reject(reason?: unknown) {
    // already settled promises are a no-op
    if (this.#state !== "pending") {
      return;
    }
    this.#state = "fulfilled";
    this.#reject(reason);
  }

  /** @param {T | PromiseLike<T>} value */
  resolve(value: T | PromiseLike<T>) {
    // already settled promises are a no-op
    if (this.#state !== "pending") {
      return;
    }
    this.#state = "fulfilled";
    this.#resolve(value);
  }
}

/**
 * @template T
 * @param {T | PromiseLike<T>} value
 * @returns {Promise<T>}
 */
function resolvePromiseWith<T>(value: T | PromiseLike<T>): Promise<T> {
  return new Promise((resolve) => resolve(value));
}

/**
 * Like Deferred, but only materializes its Promise when someone actually
 * reads it. Used for TransformStream's [[backpressureChangePromise]], which
 * is re-created on every backpressure flip (per chunk in steady state) but
 * often never observed. Resolve-only: no reject support.
 * @template T
 */
class LazyDeferred<T> {
  /** @type {Promise<T> | null} */
  #promise: Promise<T> | null = null;
  /** @type {((value: T) => void) | null} */
  #resolve: ((value: T) => void) | null = null;
  #settled = false;

  /** @returns {Promise<T>} */
  get promise(): Promise<T> {
    if (this.#promise === null) {
      if (this.#settled) {
        this.#promise = PromiseResolve(undefined as T);
      } else {
        this.#promise = new Promise((resolve) => {
          this.#resolve = resolve;
        });
      }
    }
    return this.#promise;
  }

  /** @param {T} value */
  resolve(value: T) {
    if (this.#settled) {
      return;
    }
    this.#settled = true;
    if (this.#resolve !== null) {
      this.#resolve(value);
      this.#resolve = null;
    }
  }
}

/** @type {Promise<undefined> | undefined} */
let _resolvedPromise: Promise<undefined> | undefined;
/**
 * Shared resolved promise for hot paths that only need a base to hang a
 * `.then()` off of. Created lazily so it isn't baked into the snapshot.
 * @returns {Promise<undefined>}
 */
function resolvedPromise(): Promise<undefined> {
  return (_resolvedPromise ??= PromiseResolve(undefined));
}

/** @param {any} e */
function rethrowAssertionErrorRejection(e: unknown) {
  if (e && ObjectPrototypeIsPrototypeOf(AssertionError.prototype, e)) {
    queueMicrotask(() => {
      core.print(`[error]: Internal Error: ${(e as Error).stack}\n`, true);
    });
  }
}

/** @param {Promise<unknown>} promise */
function setPromiseIsHandledToTrue(promise: Promise<unknown>) {
  PromisePrototypeThen(promise, undefined, rethrowAssertionErrorRejection);
}

/**
 * @template T
 * @template TResult1
 * @template TResult2
 * @param {Promise<T>} promise
 * @param {(value: T) => TResult1 | PromiseLike<TResult1>} fulfillmentHandler
 * @param {(reason: unknown) => TResult2 | PromiseLike<TResult2>=} rejectionHandler
 * @returns {Promise<TResult1 | TResult2>}
 */
function transformPromiseWith<T, TResult1, TResult2>(
  promise: Promise<T>,
  fulfillmentHandler:
    ((value: T) => TResult1 | PromiseLike<TResult1>) | undefined,
  rejectionHandler?: (reason: unknown) => TResult2 | PromiseLike<TResult2>,
): Promise<TResult1 | TResult2> {
  return PromisePrototypeThen(
    promise,
    fulfillmentHandler,
    rejectionHandler,
  ) as Promise<TResult1 | TResult2>;
}

/**
 * @template T
 * @template TResult
 * @param {Promise<T>} promise
 * @param {(value: T) => TResult | PromiseLike<TResult>} onFulfilled
 * @returns {void}
 */
function uponFulfillment<T, TResult>(
  promise: Promise<T>,
  onFulfilled: (value: T) => TResult | PromiseLike<TResult>,
): void {
  uponPromise(promise, onFulfilled);
}

/**
 * @template T
 * @template TResult
 * @param {Promise<T>} promise
 * @param {(value: T) => TResult | PromiseLike<TResult>} onRejected
 * @returns {void}
 */
function uponRejection<T, TResult>(
  promise: Promise<T>,
  onRejected: (reason: unknown) => TResult | PromiseLike<TResult>,
): void {
  uponPromise(promise, undefined, onRejected);
}

/**
 * @template T
 * @template TResult1
 * @template TResult2
 * @param {Promise<T>} promise
 * @param {(value: T) => TResult1 | PromiseLike<TResult1>} onFulfilled
 * @param {(reason: unknown) => TResult2 | PromiseLike<TResult2>=} onRejected
 * @returns {void}
 */
function uponPromise<T, TResult1, TResult2>(
  promise: Promise<T>,
  onFulfilled: ((value: T) => TResult1 | PromiseLike<TResult1>) | undefined,
  onRejected?: (reason: unknown) => TResult2 | PromiseLike<TResult2>,
): void {
  // Optimized: single .then() instead of double promise chain.
  // The original code was:
  //   PromisePrototypeThen(
  //     PromisePrototypeThen(promise, onFulfilled, onRejected),
  //     undefined, rethrowAssertionErrorRejection);
  // This created 2 promises per call. We collapse it into 1 by wrapping
  // the handlers with try/catch to catch assertion errors thrown by them.
  PromisePrototypeThen(
    promise,
    onFulfilled &&
      ((v) => {
        try {
          onFulfilled(v);
        } catch (e) {
          rethrowAssertionErrorRejection(e);
        }
      }),
    onRejected
      ? (e) => {
          try {
            onRejected(e);
          } catch (err) {
            rethrowAssertionErrorRejection(err);
          }
        }
      : rethrowAssertionErrorRejection,
  );
}

interface QueueNode<T> {
  value: T;
  size: number;
  next: QueueNode<T> | null;
}

class Queue<T = unknown> {
  #head: QueueNode<T> | null = null;
  #tail: QueueNode<T> | null = null;
  #size = 0;

  enqueue(value: T) {
    return this.enqueueWithSize(value, 1);
  }

  // Stores the chunk size inline in the list node instead of a separate
  // { value, size } wrapper, so a sized enqueue costs a single allocation.
  enqueueWithSize(value: T, size: number) {
    const node: QueueNode<T> = { value, size, next: null };
    if (this.#head === null) {
      this.#head = node;
      this.#tail = node;
    } else {
      this.#tail!.next = node;
      this.#tail = node;
    }
    return ++this.#size;
  }

  dequeue() {
    const node = this.dequeueNode();
    return node === null ? null : node.value;
  }

  // Returns the internal { value, size, next } node. Only for use by
  // dequeueValue(), which needs both the value and its size.
  dequeueNode() {
    const node = this.#head;
    if (node === null) {
      return null;
    }

    if (this.#head === this.#tail) {
      this.#tail = null;
    }
    this.#head = this.#head!.next;
    this.#size--;
    return node;
  }

  peek() {
    if (this.#head === null) {
      return null;
    }

    return this.#head.value;
  }

  get size() {
    return this.#size;
  }
}

/**
 * @param {ArrayBufferLike} O
 * @returns {boolean}
 */
function isDetachedBuffer(O: ArrayBufferLike): boolean {
  if (isSharedArrayBuffer(O)) {
    return false;
  }
  return ArrayBufferPrototypeGetDetached(O);
}

/**
 * @param {ArrayBufferLike} O
 * @returns {boolean}
 */
function canTransferArrayBuffer(O: ArrayBufferLike): boolean {
  assert(typeof O === "object");
  assert(isAnyArrayBuffer(O));
  if (isDetachedBuffer(O)) {
    return false;
  }
  // TODO(@crowlKats): 4. If SameValue(O.[[ArrayBufferDetachKey]], undefined) is false, return false.
  return true;
}

/**
 * @param {ArrayBufferLike} O
 * @returns {number}
 */
function getArrayBufferByteLength(O: ArrayBufferLike): number {
  if (isSharedArrayBuffer(O)) {
    return SharedArrayBufferPrototypeGetByteLength(O);
  } else {
    return ArrayBufferPrototypeGetByteLength(O);
  }
}

/**
 * @param {ArrayBufferView} O
 * @returns {Uint8Array}
 */
function cloneAsUint8Array(O: ArrayBufferView): Uint8Array {
  assert(typeof O === "object");
  assert(ArrayBufferIsView(O));
  if (isTypedArray(O)) {
    return TypedArrayPrototypeSlice(
      new Uint8Array(
        TypedArrayPrototypeGetBuffer(O as Uint8Array),
        TypedArrayPrototypeGetByteOffset(O as Uint8Array),
        TypedArrayPrototypeGetByteLength(O as Uint8Array),
      ),
    );
  } else {
    return TypedArrayPrototypeSlice(
      new Uint8Array(
        DataViewPrototypeGetBuffer(O as DataView),
        DataViewPrototypeGetByteOffset(O as DataView),
        DataViewPrototypeGetByteLength(O as DataView),
      ),
    );
  }
}

// Using SymbolFor to make globally available. This is used by `node:stream`
// to interop with the web streams API.
const _isClosedPromise: unique symbol = SymbolFor(
  "nodejs.webstream.isClosedPromise",
) as never;
// Set on a stream to a function that errors its controller. `node:stream`'s
// `addAbortSignal` uses this to abort a web stream from an AbortSignal.
const _controllerErrorFunction: unique symbol = SymbolFor(
  "nodejs.webstream.controllerErrorFunction",
) as never;

const _abortAlgorithm: unique symbol = Symbol("[[abortAlgorithm]]") as never;
const _abortSteps: unique symbol = Symbol("[[AbortSteps]]") as never;
const _autoAllocateChunkSize: unique symbol = Symbol(
  "[[autoAllocateChunkSize]]",
) as never;
const _backpressure: unique symbol = Symbol("[[backpressure]]") as never;
const _backpressureChangePromise: unique symbol = Symbol(
  "[[backpressureChangePromise]]",
) as never;
const _byobRequest: unique symbol = Symbol("[[byobRequest]]") as never;
const _cancelAlgorithm: unique symbol = Symbol("[[cancelAlgorithm]]") as never;
const _cancelSteps: unique symbol = Symbol("[[CancelSteps]]") as never;
const _close: unique symbol = Symbol("close sentinel") as never;
const _closeAlgorithm: unique symbol = Symbol("[[closeAlgorithm]]") as never;
const _closedPromise: unique symbol = Symbol("[[closedPromise]]") as never;
const _closeRequest: unique symbol = Symbol("[[closeRequest]]") as never;
const _closeRequested: unique symbol = Symbol("[[closeRequested]]") as never;
const _controller: unique symbol = Symbol("[[controller]]") as never;
const _detached: unique symbol = Symbol("[[Detached]]") as never;
const _disturbed: unique symbol = Symbol("[[disturbed]]") as never;
const _errorSteps: unique symbol = Symbol("[[ErrorSteps]]") as never;
const _finishPromise: unique symbol = Symbol("[[finishPromise]]") as never;
const _flushAlgorithm: unique symbol = Symbol("[[flushAlgorithm]]") as never;
const _globalObject: unique symbol = Symbol("[[globalObject]]") as never;
const _highWaterMark: unique symbol = Symbol("[[highWaterMark]]") as never;
const _inFlightCloseRequest: unique symbol = Symbol(
  "[[inFlightCloseRequest]]",
) as never;
const _inFlightWriteRequest: unique symbol = Symbol(
  "[[inFlightWriteRequest]]",
) as never;
const _pendingAbortRequest: unique symbol = Symbol(
  "[pendingAbortRequest]",
) as never;
const _pendingPullIntos: unique symbol = Symbol(
  "[[pendingPullIntos]]",
) as never;
const _preventCancel: unique symbol = Symbol("[[preventCancel]]") as never;
// Implementation slots (not spec slots): single-bracket convention.
const _onPullFulfilled: unique symbol = Symbol("[onPullFulfilled]") as never;
const _onPullRejected: unique symbol = Symbol("[onPullRejected]") as never;
const _pullAgain: unique symbol = Symbol("[[pullAgain]]") as never;
const _pullAlgorithm: unique symbol = Symbol("[[pullAlgorithm]]") as never;
const _pulling: unique symbol = Symbol("[[pulling]]") as never;
const _pullSteps: unique symbol = Symbol("[[PullSteps]]") as never;
const _releaseSteps: unique symbol = Symbol("[[ReleaseSteps]]") as never;
const _queue: unique symbol = Symbol("[[queue]]") as never;
const _queueTotalSize: unique symbol = Symbol("[[queueTotalSize]]") as never;
const _readable: unique symbol = Symbol("[[readable]]") as never;
const _reader: unique symbol = Symbol("[[reader]]") as never;
const _readRequests: unique symbol = Symbol("[[readRequests]]") as never;
const _readIntoRequests: unique symbol = Symbol(
  "[[readIntoRequests]]",
) as never;
const _readyPromise: unique symbol = Symbol("[[readyPromise]]") as never;
const _signal: unique symbol = Symbol("[[signal]]") as never;
const _started: unique symbol = Symbol("[[started]]") as never;
const _state: unique symbol = Symbol("[[state]]") as never;
const _storedError: unique symbol = Symbol("[[storedError]]") as never;
const _strategyHWM: unique symbol = Symbol("[[strategyHWM]]") as never;
const _strategySizeAlgorithm: unique symbol = Symbol(
  "[[strategySizeAlgorithm]]",
) as never;
const _stream: unique symbol = Symbol("[[stream]]") as never;
const _transformAlgorithm: unique symbol = Symbol(
  "[[transformAlgorithm]]",
) as never;
const _isIdentityTransform: unique symbol = Symbol(
  "[[isIdentityTransform]]",
) as never;
// Set on the writable side of an identity TransformStream, pointing back at
// the TransformStream; lets pipeTo route chunks straight into the
// transform's readable controller (see readableStreamPipeTo). An
// implementation slot, not a spec slot: single-bracket convention.
const _identityBypassTS: unique symbol = Symbol("[identityBypassTS]") as never;
const _onSinkWriteFulfilled: unique symbol = Symbol(
  "[[onSinkWriteFulfilled]]",
) as never;
const _onSinkWriteRejected: unique symbol = Symbol(
  "[[onSinkWriteRejected]]",
) as never;
// Implementation slots (not spec slots): the user's underlying source and
// its converted dictionary, read by the shared underlying-source
// algorithms below so stream construction stores two references instead
// of allocating up to three wrapper closures per stream.
const _underlyingSource: unique symbol = Symbol("[underlyingSource]") as never;
const _underlyingSourceDict: unique symbol = Symbol(
  "[underlyingSourceDict]",
) as never;
const _view: unique symbol = Symbol("[[view]]") as never;
const _writable: unique symbol = Symbol("[[writable]]") as never;
const _writeAlgorithm: unique symbol = Symbol("[[writeAlgorithm]]") as never;
const _writer: unique symbol = Symbol("[[writer]]") as never;
const _writeRequests: unique symbol = Symbol("[[writeRequests]]") as never;
const _brand: typeof webidl.brand = webidl.brand;
const _privateCustomInspect = SymbolFor("Deno.privateCustomInspect");

function noop() {}
async function noopAsync() {}
const _defaultStartAlgorithm = noop;
const _defaultWriteAlgorithm = noopAsync;
const _defaultCloseAlgorithm = noopAsync;
const _defaultAbortAlgorithm = noopAsync;
// Pull algorithms may return undefined instead of a promise to signal
// synchronous completion; callPullIfNeeded then runs its "upon
// fulfillment" steps synchronously with no promise or microtask hop.
const _defaultPullAlgorithm = noop as () => undefined;
const _defaultFlushAlgorithm = noopAsync;
const _defaultCancelAlgorithm = noopAsync;

/**
 * @template R
 * @param {ReadableStream<R>} stream
 * @returns {ReadableStreamDefaultReader<R>}
 */
function acquireReadableStreamDefaultReader<R>(
  stream: ReadableStream<R>,
): ReadableStreamDefaultReader<R> {
  const reader = new ReadableStreamDefaultReader(_brand);
  setUpReadableStreamDefaultReader(reader, stream);
  return reader;
}

/**
 * @template R
 * @param {ReadableStream<R>} stream
 * @returns {ReadableStreamBYOBReader}
 */
function acquireReadableStreamBYOBReader(
  stream: ReadableStream,
): ReadableStreamBYOBReader {
  const reader = new ReadableStreamBYOBReader(_brand);
  setUpReadableStreamBYOBReader(reader, stream);
  return reader;
}

/**
 * @template W
 * @param {WritableStream<W>} stream
 * @returns {WritableStreamDefaultWriter<W>}
 */
function acquireWritableStreamDefaultWriter<W>(
  stream: WritableStream<W>,
): WritableStreamDefaultWriter<W> {
  return new WritableStreamDefaultWriter(stream);
}

/**
 * The pull algorithm may return undefined instead of a promise to signal
 * synchronous completion (see callPullIfNeeded); the cancel algorithm must
 * return a promise.
 * @template R
 * @param {() => void} startAlgorithm
 * @param {() => Promise<void> | undefined} pullAlgorithm
 * @param {(reason: unknown) => Promise<void>} cancelAlgorithm
 * @param {number=} highWaterMark
 * @param {((chunk: R) => number)=} sizeAlgorithm
 * @returns {ReadableStream<R>}
 */
function createReadableStream<R>(
  startAlgorithm: (controller: ReadableStreamDefaultController<R>) => unknown,
  pullAlgorithm: (
    controller: ReadableStreamDefaultController<R>,
  ) => Promise<void> | undefined,
  cancelAlgorithm: (reason: unknown) => Promise<void>,
  highWaterMark: number = 1,
  sizeAlgorithm: (chunk: R) => number = defaultSizeAlgorithm,
): ReadableStream<R> {
  assert(isNonNegativeNumber(highWaterMark));
  /** @type {ReadableStream} */
  const stream: ReadableStream = new ReadableStream(_brand);
  initializeReadableStream(stream);
  const controller = new ReadableStreamDefaultController(_brand);
  setUpReadableStreamDefaultController(
    stream,
    controller,
    startAlgorithm,
    pullAlgorithm,
    cancelAlgorithm,
    highWaterMark,
    sizeAlgorithm,
  );
  return stream;
}

/**
 * @template W
 * @param {(controller: WritableStreamDefaultController<W>) => Promise<void>} startAlgorithm
 * @param {(chunk: W) => Promise<void>} writeAlgorithm
 * @param {() => Promise<void>} closeAlgorithm
 * @param {(reason: unknown) => Promise<void>} abortAlgorithm
 * @param {number} highWaterMark
 * @param {(chunk: W) => number} sizeAlgorithm
 * @returns {WritableStream<W>}
 */
function createWritableStream<W>(
  startAlgorithm: (controller: WritableStreamDefaultController<W>) => unknown,
  writeAlgorithm: (chunk: W) => Promise<void>,
  closeAlgorithm: () => Promise<void>,
  abortAlgorithm: (reason: unknown) => Promise<void>,
  highWaterMark: number,
  sizeAlgorithm: (chunk: W) => number,
): WritableStream<W> {
  assert(isNonNegativeNumber(highWaterMark));
  const stream = new WritableStream(_brand);
  initializeWritableStream(stream);
  const controller = new WritableStreamDefaultController(_brand);
  setUpWritableStreamDefaultController(
    stream,
    controller,
    startAlgorithm,
    writeAlgorithm,
    closeAlgorithm,
    abortAlgorithm,
    highWaterMark,
    sizeAlgorithm,
  );
  return stream;
}

/**
 * @template T
 * @param {{ [_queue]: Queue<T>, [_queueTotalSize]: number }} container
 * @returns {T}
 */
function dequeueValue<T>(container: {
  [_queue]: Queue<T>;
  [_queueTotalSize]: number;
}): T {
  assert(container[_queue] && typeof container[_queueTotalSize] === "number");
  assert(container[_queue].size);
  const node = container[_queue].dequeueNode()!;
  container[_queueTotalSize] -= node.size;
  if (container[_queueTotalSize] < 0) {
    container[_queueTotalSize] = 0;
  }
  return node.value;
}
/**
 * @template T
 * @param {{ [_queue]: Queue<T | typeof _close>, [_queueTotalSize]: number }} container
 * @param {T} value
 * @param {number} size
 * @returns {void}
 */
function enqueueValueWithSize<T>(
  container: { [_queue]: Queue<T | typeof _close>; [_queueTotalSize]: number },
  value: T,
  size: number,
): void {
  assert(container[_queue] && typeof container[_queueTotalSize] === "number");
  if (isNonNegativeNumber(size) === false) {
    throw new RangeError(
      "Cannot enqueue value with size: chunk size must be a positive number",
    );
  }
  if (size === Infinity) {
    throw new RangeError(
      "Cannot enqueue value with size: chunk size is invalid",
    );
  }
  container[_queue].enqueueWithSize(value, size);
  container[_queueTotalSize] += size;
}

/**
 * @param {QueuingStrategy} strategy
 * @param {number} defaultHWM
 */
function extractHighWaterMark(
  strategy: { highWaterMark?: number | undefined },
  defaultHWM: number,
) {
  if (strategy.highWaterMark === undefined) {
    return defaultHWM;
  }
  const highWaterMark = strategy.highWaterMark;
  if (NumberIsNaN(highWaterMark) || highWaterMark < 0) {
    throw new RangeError(
      `Expected highWaterMark to be a positive number or Infinity, got "${highWaterMark}".`,
    );
  }
  return highWaterMark;
}

/**
 * Shared size algorithm for the default queuing strategy. Hot paths compare
 * against it by identity to skip the per-chunk call (and its try/catch).
 * @returns {number}
 */
function defaultSizeAlgorithm(): number {
  return 1;
}

/**
 * @template T
 * @param {QueuingStrategy<T>} strategy
 * @return {(chunk: T) => number}
 */
function extractSizeAlgorithm<T>(
  strategy: QueuingStrategy<T>,
): (chunk: T) => number {
  if (strategy.size === undefined) {
    return defaultSizeAlgorithm;
  }
  return (chunk) =>
    webidl.invokeCallbackFunction(
      strategy.size!,
      [chunk],
      undefined,
      webidl.converters["unrestricted double"],
      "Failed to execute `sizeAlgorithm`",
    );
}

/**
 * The pull algorithm may return undefined instead of a promise to signal
 * synchronous completion (see callPullIfNeeded); the cancel algorithm must
 * return a promise.
 * @param {(controller: ReadableByteStreamController) => unknown} startAlgorithm
 * @param {(controller: ReadableByteStreamController) => Promise<void> | undefined} pullAlgorithm
 * @param {(reason: unknown) => Promise<void>} cancelAlgorithm
 * @returns {ReadableStream}
 */
function createReadableByteStream(
  startAlgorithm: (controller: ReadableByteStreamController) => unknown,
  pullAlgorithm: (controller: ReadableByteStreamController) => Promise<void> | undefined,
  cancelAlgorithm: (reason: unknown) => Promise<void>,
): ByteStream {
  const stream = new ReadableStream(_brand);
  initializeReadableStream(stream);
  const controller = new ReadableByteStreamController(_brand);
  setUpReadableByteStreamController(
    stream,
    controller,
    startAlgorithm,
    pullAlgorithm,
    cancelAlgorithm,
    0,
    undefined,
  );
  return stream as ByteStream;
}

/**
 * @param {ReadableStream} stream
 * @returns {void}
 */
function initializeReadableStream(stream: ReadableStream): void {
  stream[_state] = "readable";
  stream[_reader] = stream[_storedError] = undefined as never;
  stream[_disturbed] = false;
  stream[_isClosedPromise] = new Deferred();
}

/**
 * @template I
 * @template O
 * @param {TransformStream<I, O>} stream
 * @param {Deferred<void>} startPromise
 * @param {number} writableHighWaterMark
 * @param {(chunk: I) => number} writableSizeAlgorithm
 * @param {number} readableHighWaterMark
 * @param {(chunk: O) => number} readableSizeAlgorithm
 */
function initializeTransformStream<I, O>(
  stream: TransformStream<I, O>,
  startPromise: Deferred<void>,
  writableHighWaterMark: number,
  writableSizeAlgorithm: (chunk: I) => number,
  readableHighWaterMark: number,
  readableSizeAlgorithm: (chunk: O) => number,
) {
  function startAlgorithm() {
    return startPromise.promise;
  }

  function writeAlgorithm(chunk: I) {
    return transformStreamDefaultSinkWriteAlgorithm(stream, chunk);
  }

  function abortAlgorithm(reason: unknown) {
    return transformStreamDefaultSinkAbortAlgorithm(stream, reason);
  }

  function closeAlgorithm() {
    return transformStreamDefaultSinkCloseAlgorithm(stream);
  }

  stream[_writable] = createWritableStream(
    startAlgorithm,
    writeAlgorithm,
    closeAlgorithm,
    abortAlgorithm,
    writableHighWaterMark,
    writableSizeAlgorithm,
  );

  function pullAlgorithm() {
    return transformStreamDefaultSourcePullAlgorithm(stream);
  }

  function cancelAlgorithm(reason: unknown) {
    return transformStreamDefaultSourceCancelAlgorithm(stream, reason);
  }

  stream[_readable] = createReadableStream(
    startAlgorithm,
    pullAlgorithm,
    cancelAlgorithm,
    readableHighWaterMark,
    readableSizeAlgorithm,
  );

  stream[_backpressure] = stream[_backpressureChangePromise] =
    undefined as never;
  transformStreamSetBackpressure(stream, true);
  stream[_controller] = undefined as never;
}

/** @param {WritableStream} stream */
function initializeWritableStream(stream: WritableStream) {
  stream[_state] = "writable";
  stream[_storedError] =
    stream[_writer] =
    stream[_controller] =
    stream[_inFlightWriteRequest] =
    stream[_closeRequest] =
    stream[_inFlightCloseRequest] =
    stream[_pendingAbortRequest] =
      undefined as never;
  stream[_writeRequests] = new Queue();
  stream[_backpressure] = false;
  stream[_isClosedPromise] = new Deferred();
}

/**
 * @param {unknown} v
 * @returns {v is number}
 */
function isNonNegativeNumber(v: unknown): v is number {
  return typeof v === "number" && v >= 0;
}

/**
 * @param {unknown} value
 * @returns {value is ReadableStream}
 */
function isReadableStream(value: unknown): value is ReadableStream {
  return !(
    typeof value !== "object" ||
    value === null ||
    !(value as Record<symbol, unknown>)[_controller]
  );
}

/**
 * @param {ReadableStream} stream
 * @returns {boolean}
 */
function isReadableStreamLocked(stream: ReadableStream): boolean {
  return stream[_reader] !== undefined;
}

/**
 * @param {unknown} value
 * @returns {value is ReadableStreamDefaultReader}
 */
function isReadableStreamDefaultReader(
  value: unknown,
): value is ReadableStreamDefaultReader {
  return !(
    typeof value !== "object" ||
    value === null ||
    !(value as Record<symbol, unknown>)[_readRequests]
  );
}

/**
 * @param {unknown} value
 * @returns {value is ReadableStreamBYOBReader}
 */
function isReadableStreamBYOBReader(
  value: unknown,
): value is ReadableStreamBYOBReader {
  return !(
    typeof value !== "object" ||
    value === null ||
    !ReflectHas(value, _readIntoRequests)
  );
}

/**
 * @param {ReadableStream} stream
 * @returns {boolean}
 */
function isReadableStreamDisturbed(stream: ReadableStream): boolean {
  assert(isReadableStream(stream));
  return stream[_disturbed];
}

/**
 * @param {Error | string | undefined} error
 * @returns {string}
 */
function extractStringErrorFromError(
  error: Error | string | undefined,
): string {
  if (typeof error == "string") {
    return error;
  }
  const message = error?.message;
  const stringMessage = typeof message == "string" ? message : String(message);
  return stringMessage;
}

// We don't want to leak resources associated with our sink, even if something bad happens
const READABLE_STREAM_SOURCE_REGISTRY = new SafeFinalizationRegistry((rid) => {
  op_readable_stream_resource_close(rid);
});

class ResourceStreamResourceSink {
  rid: number | undefined;
  constructor(rid: number | null) {
    // `op_readable_stream_resource_get_sink` returns null only if the stream
    // resource vanished between allocate and here, which shouldn't happen.
    // Normalize to undefined and leave the sink inert in that case.
    this.rid = rid ?? undefined;
    if (this.rid !== undefined) {
      READABLE_STREAM_SOURCE_REGISTRY.register(this, this.rid, this);
    }
  }
  close() {
    if (this.rid === undefined) {
      return;
    }
    READABLE_STREAM_SOURCE_REGISTRY.unregister(this);
    op_readable_stream_resource_close(this.rid);
    this.rid = undefined;
  }
}

/**
 * @param {ReadableStreamDefaultReader<Uint8Array>} reader
 * @param {any} sink
 * @param {Uint8Array} chunk
 */
async function readableStreamWriteChunkFn(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  sink: ResourceStreamResourceSink,
  chunk: Uint8Array,
) {
  // Empty Uint8Array chunk. Re-read.
  if (
    TypedArrayPrototypeGetSymbolToStringTag(chunk) === "Uint8Array" &&
    TypedArrayPrototypeGetByteLength(chunk) == 0
  ) {
    return true;
  }

  const res = op_readable_stream_resource_write_sync(sink.rid, chunk);
  if (res == 0) {
    // Closed
    await reader.cancel("resource closed");
    sink.close();

    return false;
  } else if (res == 1) {
    return true;
  } else if (res == 2) {
    // Full. If the channel is full, we perform an async await until we can write, and then return
    // to a synchronous loop.
    if (await op_readable_stream_resource_write_buf(sink.rid, chunk)) {
      return true;
    } else {
      await reader.cancel("resource closed");
      sink.close();

      return false;
    }
  }
  return undefined;
}

/**
 * @param {ReadableStreamDefaultReader<Uint8Array>} reader
 * @param {any} sink
 * @param {((error: unknown) => void) | undefined} onError
 */
async function readableStreamReadFn(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  sink: ResourceStreamResourceSink,
  onError: ((error: unknown) => void) | undefined,
) {
  let loop = true;

  // The read request, its handlers, and the write continuation are hoisted
  // out of the loop and allocated once per stream instead of once per
  // chunk; the per-iteration state travels through the `reentrant`,
  // `hasChunk`, `gotChunk`, and `promise` slots, which is safe because
  // exactly one read is in flight per iteration.
  let reentrant = true;
  let hasChunk = false;
  let gotChunk: Uint8Array | undefined = undefined;
  /** @type {Deferred<boolean>} */
  let promise: Deferred<boolean>;

  const onWriteFulfilled = (loop: boolean) => promise.resolve(loop);
  const onWriteRejected = (e: unknown) => promise.reject(e);

  const readRequest = {
    chunkSteps(chunk: Uint8Array) {
      // If the read completed synchronously, write the chunk after
      // reentrancy ends.
      if (reentrant) {
        hasChunk = true;
        gotChunk = chunk;
      } else {
        PromisePrototypeThen(
          readableStreamWriteChunkFn(reader, sink, chunk),
          onWriteFulfilled,
          onWriteRejected,
        );
      }
    },
    closeSteps() {
      sink.close();
      promise.resolve(false);
    },
    errorSteps(error: unknown) {
      // Surface the original error (with its stack) to the owner of the
      // resource before we flatten it to a string for the Rust side. Without
      // this hook the error is otherwise swallowed: it is converted to a
      // plain message, pushed into the channel and used only to abort the
      // underlying transport, so e.g. a throwing `TransformStream` feeding a
      // `Deno.serve` response body would fail with nothing implicating the
      // faulty callback. See https://github.com/denoland/deno/issues/19867.
      if (onError !== undefined) {
        onError(error);
      }
      const success = op_readable_stream_resource_write_error(
        sink.rid,
        extractStringErrorFromError(error as Error | string | undefined),
      );
      // We don't cancel the reader if there was an error reading. We'll let the downstream
      // consumer close the resource after it receives the error.
      if (!success) {
        PromisePrototypeThen(
          reader.cancel("resource closed"),
          () => {
            sink.close();
            promise.resolve(false);
          },
          onWriteRejected,
        );
      } else {
        sink.close();
        promise.resolve(false);
      }
    },
  };

  while (loop) {
    // The ops here look like op_write_all/op_close, but we're not actually writing to a
    // real resource.
    reentrant = true;
    hasChunk = false;
    gotChunk = undefined;
    promise = new Deferred();
    readableStreamDefaultReaderRead(reader, readRequest);
    reentrant = false;
    if (hasChunk) {
      PromisePrototypeThen(
        readableStreamWriteChunkFn(reader, sink, gotChunk!),
        onWriteFulfilled,
        onWriteRejected,
      );
    }

    loop = await promise.promise;
  }
}

/**
 * Create a new resource that wraps a ReadableStream. The resource will support
 * read operations, and those read operations will be fed by the output of the
 * ReadableStream source.
 * @param {ReadableStream<Uint8Array>} stream
 * @param {number | undefined} length
 * @param {((error: unknown) => void) | undefined} onError Invoked with the
 *   original error (including its stack) if the stream errors while being
 *   drained into the resource. Lets the owner report an otherwise swallowed
 *   error before it is flattened to a string for the transport.
 * @returns {number}
 */
function resourceForReadableStream(
  stream: ReadableStream<Uint8Array>,
  length?: number | null | undefined,
  onError?: ((error: unknown) => void) | undefined,
): number {
  const reader = acquireReadableStreamDefaultReader(stream);

  // Allocate the resource
  const rid =
    typeof length == "number"
      ? op_readable_stream_resource_allocate_sized(length)
      : op_readable_stream_resource_allocate();

  // Close the Reader we get from the ReadableStream when the resource is closed, ignoring any errors
  PromisePrototypeCatch(
    PromisePrototypeThen(op_readable_stream_resource_await_close(rid), () => {
      PromisePrototypeCatch(reader.cancel("resource closed"), () => {});
    }),
    () => {},
  );

  // The sink is its own resource (a clone of the channel) with an id
  // independent of the read side's `rid`.
  const sink = new ResourceStreamResourceSink(
    op_readable_stream_resource_get_sink(rid),
  );

  // Trigger the first read
  PromisePrototypeCatch(readableStreamReadFn(reader, sink, onError), (err) => {
    if (sink.rid !== undefined) {
      op_readable_stream_resource_write_error(
        sink.rid,
        extractStringErrorFromError(err),
      );
      sink.close();
    }
    PromisePrototypeCatch(reader.cancel(err), () => {});
    if (onError !== undefined) {
      onError(err);
    }
  });

  return rid;
}

const DEFAULT_CHUNK_SIZE = 64 * 1024; // 64 KiB

// A finalization registry to clean up underlying resources that are GC'ed.
const RESOURCE_REGISTRY = new SafeFinalizationRegistry(
  (
    resource:
      | number
      | {
          __proto__?: null;
          rid: number;
          onClose: () => void;
        },
  ) => {
    if (typeof resource === "number") {
      core.tryClose(resource);
    } else {
      core.tryClose(resource.rid);
      resource.onClose();
    }
  },
);

const _readAll: unique symbol = Symbol("[[readAll]]") as never;
const _original: unique symbol = Symbol("[[original]]") as never;

/**
 * If the error thrown while reading from / writing to a resource-backed stream
 * is a terse "Bad resource ID" error, replace it with a clearer message
 * explaining that the stream's underlying resource was closed or consumed.
 *
 * @param {unknown} e The error thrown by the underlying read/write op.
 * @returns {unknown} The (possibly annotated) error to surface to the stream.
 */
function annotateResourceStreamError(e: unknown): unknown {
  if (
    ObjectPrototypeIsPrototypeOf(core.BadResourcePrototype, e as object) &&
    (e as Error).message === "Bad resource ID"
  ) {
    (e as Error).message =
      "The stream's underlying resource was closed or consumed";
  }
  return e;
}

/**
 * Create a new ReadableStream object that is backed by a resource that
 * implements reading operations. This object contains enough metadata to
 * allow callers to access the underlying resource if needed.
 *
 * @param {number} rid The resource ID to read from.
 * @param {boolean=} autoClose If the resource should be auto-closed when the stream closes. Defaults to true.
 * @param {function(*)=} cfn A custom stream constructor.
 * @param {function(*, *)=} onError A custom resource read error handler.
 * @param {function()=} onClose Called when the resource is no longer owned by the stream.
 * @returns {ReadableStream<Uint8Array>}
 */
function readableStreamForRid(
  rid: number,
  autoClose: boolean = true,
  cfn?: (brand: typeof _brand) => ReadableStream,
  onError?: (controller: ReadableByteStreamController, error: unknown) => void,
  onClose?: () => void,
): ReadableStream<Uint8Array> {
  const stream = cfn ? cfn(_brand) : new ReadableStream(_brand);
  const owner = {
    __proto__: null,
    active: autoClose,
    onClose,
  };
  stream[_resourceBacking] = { rid, autoClose, owner };

  const tryClose = () => {
    if (!owner.active) return;
    owner.active = false;
    RESOURCE_REGISTRY.unregister(stream);
    core.tryClose(rid);
    if (owner.onClose !== undefined) {
      const callback = owner.onClose;
      owner.onClose = undefined;
      callback();
    }
  };

  const cancelRead = () => {
    core.cancelRead(rid);
  };

  if (autoClose) {
    RESOURCE_REGISTRY.register(
      stream,
      onClose === undefined ? rid : { __proto__: null, rid, onClose },
      stream,
    );
  }

  const underlyingSource = {
    type: "bytes" as const,
    async pull(controller: ReadableByteStreamController) {
      const v = controller.byobRequest!.view!;
      try {
        if (controller[_readAll] === true) {
          // fast path for tee'd streams consuming body
          const chunk = await core.readAll(rid);
          if (TypedArrayPrototypeGetByteLength(chunk) > 0) {
            controller.enqueue(chunk);
          }
          controller.close();
          tryClose();
          return;
        }

        const bytesRead = await core.read(rid, v);
        if (bytesRead === 0) {
          tryClose();
          controller.close();
          controller.byobRequest!.respond(0);
        } else if (
          readableStreamHasDefaultReader(stream) &&
          bytesRead < TypedArrayPrototypeGetByteLength(v)
        ) {
          // Do not retain the unused part of an auto-allocated buffer.
          controller.enqueue(TypedArrayPrototypeSlice(v, 0, bytesRead));
        } else {
          controller.byobRequest!.respond(bytesRead);
        }
      } catch (e) {
        const error = annotateResourceStreamError(e);
        if (onError) {
          onError(controller, error);
        } else {
          controller.error(error);
        }
        tryClose();
      }
    },
    cancel() {
      cancelRead();
      tryClose();
    },
    autoAllocateChunkSize: DEFAULT_CHUNK_SIZE,
  };
  initializeReadableStream(stream);
  setUpReadableByteStreamControllerFromUnderlyingSource(
    stream,
    underlyingSource,
    underlyingSource,
    0,
  );
  return stream;
}

const promiseSymbol = SymbolFor("__promise");
const _isUnref: unique symbol = Symbol("isUnref") as never;
/**
 * Create a new ReadableStream object that is backed by a resource that
 * implements reading operations. This readable stream supports being
 * refed and unrefed by calling `readableStreamForRidUnrefableRef` and
 * `readableStreamForRidUnrefableUnref` on it. Unrefable streams are not
 * compatible with fast-path resource-backed streams.
 *
 * @param {number} rid The resource ID to read from.
 * @param constructor A class that extends ReadableStream.
 * @returns {ReadableStream<Uint8Array>}
 */
function readableStreamForRidUnrefable(
  rid: number,
  constructor = ReadableStream,
): ReadableStream<Uint8Array> {
  const stream = new constructor(_brand);
  stream[promiseSymbol] = undefined;
  stream[_isUnref] = false;
  stream[_resourceBackingUnrefable] = { rid, autoClose: true };
  const underlyingSource = {
    type: "bytes" as const,
    async pull(controller: ReadableByteStreamController) {
      const v = controller.byobRequest!.view!;
      try {
        const promise = core.read(rid, v);
        stream[promiseSymbol] = promise;
        if (stream[_isUnref]) core.unrefOpPromise(promise);
        const bytesRead = await promise;
        stream[promiseSymbol] = undefined;
        if (bytesRead === 0) {
          core.tryClose(rid);
          controller.close();
          controller.byobRequest!.respond(0);
        } else if (
          readableStreamHasDefaultReader(stream) &&
          bytesRead < TypedArrayPrototypeGetByteLength(v)
        ) {
          controller.enqueue(TypedArrayPrototypeSlice(v, 0, bytesRead));
        } else {
          controller.byobRequest!.respond(bytesRead);
        }
      } catch (e) {
        controller.error(annotateResourceStreamError(e));
        core.tryClose(rid);
      }
    },
    cancel() {
      core.tryClose(rid);
    },
    autoAllocateChunkSize: DEFAULT_CHUNK_SIZE,
  };
  initializeReadableStream(stream);
  setUpReadableByteStreamControllerFromUnderlyingSource(
    stream,
    underlyingSource,
    underlyingSource,
    0,
  );
  return stream;
}

function readableStreamIsUnrefable(stream: ReadableStream) {
  return ReflectHas(stream, _isUnref);
}

function readableStreamForRidUnrefableRef(stream: ReadableStream) {
  if (!readableStreamIsUnrefable(stream)) {
    throw new TypeError("Not an unrefable stream");
  }
  stream[_isUnref] = false;
  if (stream[promiseSymbol] !== undefined) {
    core.refOpPromise(stream[promiseSymbol]);
  }
}

function readableStreamForRidUnrefableUnref(stream: ReadableStream) {
  if (!readableStreamIsUnrefable(stream)) {
    throw new TypeError("Not an unrefable stream");
  }
  stream[_isUnref] = true;
  if (stream[promiseSymbol] !== undefined) {
    core.unrefOpPromise(stream[promiseSymbol]);
  }
}

function getReadableStreamResourceBacking(stream: ReadableStream) {
  return stream[_resourceBacking];
}

function transferResourceStreamOwnership(
  stream: ReadableStream | WritableStream,
) {
  const backing = stream[_resourceBacking];
  const owner = backing?.owner;
  if (backing == null || owner == null || !owner.active) {
    throw new TypeError("The stream does not own a transferable resource");
  }
  owner.active = false;
  backing.autoClose = false;
  RESOURCE_REGISTRY.unregister(stream);
  return owner.onClose;
}

/**
 * Releases the resource behind a resource-backed stream the way the stream's
 * own close path does: marks the owner inactive, drops the finalizer, closes
 * the resource and runs `onClose`. A no-op when the stream does not own it.
 */
function releaseReadableStreamResourceBacking(
  stream: ReadableStream,
  backing: ResourceBacking | null | undefined,
) {
  if (!backing?.autoClose) return;
  const owner = backing.owner;
  if (owner === undefined) {
    core.tryClose(backing.rid);
    return;
  }
  if (!owner.active) return;
  owner.active = false;
  RESOURCE_REGISTRY.unregister(stream);
  core.tryClose(backing.rid);
  const callback = owner.onClose;
  if (callback !== undefined) {
    owner.onClose = undefined;
    callback();
  }
}

function getReadableStreamResourceBackingUnrefable(stream: ReadableStream) {
  return stream[_resourceBackingUnrefable];
}

async function readableStreamCollectIntoUint8Array(
  stream: ReadableStream<Uint8Array>,
) {
  const resourceBacking =
    getReadableStreamResourceBacking(stream) ||
    getReadableStreamResourceBackingUnrefable(stream);
  const reader = acquireReadableStreamDefaultReader(stream);

  if (resourceBacking && !isReadableStreamDisturbed(stream)) {
    // fast path, read whole body in a single op call
    try {
      readableStreamDisturb(stream);
      const promise = op_read_all(resourceBacking.rid);
      if (readableStreamIsUnrefable(stream)) {
        stream[promiseSymbol] = promise;
        if (stream[_isUnref]) core.unrefOpPromise(promise);
      }
      const buf = await promise;
      stream[promiseSymbol] = undefined;
      readableStreamThrowIfErrored(stream);
      readableStreamClose(stream);
      return buf;
    } catch (err) {
      readableStreamThrowIfErrored(stream);
      readableStreamError(stream, err);
      throw err;
    } finally {
      releaseReadableStreamResourceBacking(stream, resourceBacking);
    }
  }

  // slow path
  /** @type {Uint8Array[]} */
  const chunks: Uint8Array[] = [];
  let totalLength = 0;

  // tee'd stream
  if (stream[_original]) {
    // One of the branches is consuming the stream
    // signal controller.pull that we can consume it in a single op
    stream[_original][_controller][_readAll] = true;
  }

  // Pump the stream with a single persistent read request instead of a
  // reader.read() loop: no Deferred, no {value, done} result object, and
  // no await hop per chunk. When a chunk is already queued,
  // readableStreamDefaultReaderRead invokes chunkSteps synchronously and
  // the do/while below re-arms without growing the stack; asynchronous
  // deliveries re-enter pump() from chunkSteps.
  /** @type {Deferred<void>} */
  const donePromise: Deferred<void> = new Deferred();
  let pumping = false;
  let syncChunk = false;
  /** @type {ReadRequest<Uint8Array>} */
  const readRequest: ReadRequest<Uint8Array> = {
    chunkSteps(chunk) {
      if (TypedArrayPrototypeGetSymbolToStringTag(chunk) !== "Uint8Array") {
        donePromise.reject(
          new TypeError(
            "Cannot convert value to Uint8Array while consuming the stream",
          ),
        );
        return;
      }
      ArrayPrototypePush(chunks, chunk);
      totalLength += TypedArrayPrototypeGetByteLength(chunk);
      if (pumping) {
        syncChunk = true;
      } else {
        pump();
      }
    },
    closeSteps() {
      donePromise.resolve(undefined);
    },
    errorSteps(e) {
      donePromise.reject(e);
    },
  };

  function pump() {
    pumping = true;
    do {
      syncChunk = false;
      readableStreamDefaultReaderRead(reader, readRequest);
    } while (syncChunk);
    pumping = false;
  }

  pump();
  await donePromise.promise;

  const finalBuffer = new Uint8Array(totalLength);
  let offset = 0;
  for (let i = 0; i < chunks.length; ++i) {
    const chunk = chunks[i]!;
    TypedArrayPrototypeSet(finalBuffer, chunk, offset);
    offset += TypedArrayPrototypeGetByteLength(chunk);
  }
  return finalBuffer;
}

/**
 * Create a new Writable object that is backed by a Resource that implements
 * `Resource::write` / `Resource::write_all`. This object contains enough
 * metadata to allow callers to bypass the JavaScript WritableStream
 * implementation and write directly to the underlying resource if they so
 * choose.
 *
 * @param {number} rid The resource ID to write to.
 * @param {boolean=} autoClose If the resource should be auto-closed when the stream closes. Defaults to true.
 * @param {function(*)=} cfn A custom stream constructor.
 * @param {{ bufferSize?: number, onClose?: () => void }=} options Additional stream options.
 * @returns {WritableStream<Uint8Array>}
 */
function writableStreamForRid(
  rid: number,
  autoClose: boolean = true,
  cfn?: (brand: typeof _brand) => WritableStream,
  options?: {
    __proto__?: null;
    bufferSize?: number;
    onClose?: (() => void) | undefined;
    onShutdown?: () => unknown;
    onAbort?: (reason: unknown) => unknown;
  },
): WritableStream<Uint8Array> {
  const stream = cfn ? cfn(_brand) : new WritableStream(_brand);
  const owner = {
    __proto__: null,
    active: autoClose,
    onClose: options?.onClose,
  };
  stream[_resourceBacking] = { rid, autoClose, owner };
  let onClose = options?.onClose;

  const tryClose = () => {
    if (!owner.active) return;
    owner.active = false;
    RESOURCE_REGISTRY.unregister(stream);
    core.tryClose(rid);
    if (onClose !== undefined) {
      const callback = onClose;
      onClose = undefined;
      owner.onClose = undefined;
      callback();
    }
  };

  if (autoClose) {
    RESOURCE_REGISTRY.register(
      stream,
      onClose === undefined ? rid : { __proto__: null, rid, onClose },
      stream,
    );
  }

  const bufferSize = options?.bufferSize ?? 0;
  let buffer: Uint8Array | null = null;
  let bufferOffset = 0;

  async function flushBuffer() {
    if (bufferOffset > 0) {
      const toWrite = TypedArrayPrototypeSlice(buffer!, 0, bufferOffset);
      bufferOffset = 0;
      await core.writeAll(rid, toWrite);
    }
  }

  const underlyingSink = {
    async write(chunk: unknown, controller: WritableStreamDefaultController) {
      try {
        const view = bufferSourceAsUint8Array(chunk);
        if (bufferSize > 0) {
          const chunkLen = TypedArrayPrototypeGetByteLength(view);
          // Large chunks: flush buffer then write directly
          if (chunkLen >= bufferSize) {
            await flushBuffer();
            await core.writeAll(rid, view);
            return;
          }

          // Lazily allocate buffer
          if (buffer === null) {
            buffer = new Uint8Array(bufferSize);
          }

          // If chunk won't fit, flush first
          if (bufferOffset + chunkLen > bufferSize) {
            await flushBuffer();
          }

          // Copy chunk into buffer
          TypedArrayPrototypeSet(buffer, view, bufferOffset);
          bufferOffset += chunkLen;
        } else {
          await core.writeAll(rid, view);
        }
      } catch (e) {
        controller.error(annotateResourceStreamError(e));
        tryClose();
        // Re-throw so writer.write() rejects with this specific error
        // rather than resolving successfully and only failing subsequent
        // writes via the now-errored controller.
        throw e;
      }
    },
    async close() {
      try {
        await flushBuffer();
      } catch {
        // ignore errors on flush during close
      }
      try {
        if (options?.onShutdown !== undefined) {
          await options.onShutdown();
        }
      } finally {
        tryClose();
      }
    },
    async abort(reason: unknown) {
      bufferOffset = 0;
      try {
        if (options?.onAbort !== undefined) {
          await options.onAbort(reason);
        }
      } finally {
        tryClose();
      }
    },
  };

  const highWaterMark = bufferSize > 0 ? bufferSize : 1;
  const sizeAlgorithm =
    bufferSize > 0
      ? (chunk: unknown) => bufferSourceByteLength(chunk)
      : () => 1;

  initializeWritableStream(stream);
  setUpWritableStreamDefaultControllerFromUnderlyingSink(
    stream,
    underlyingSink,
    underlyingSink,
    highWaterMark,
    sizeAlgorithm,
  );
  return stream;
}

function getWritableStreamResourceBacking(stream: WritableStream) {
  return stream[_resourceBacking];
}

/*
 * @param {ReadableStream} stream
 */
function readableStreamThrowIfErrored(stream: ReadableStream) {
  if (stream[_state] === "errored") {
    throw stream[_storedError];
  }
}

/**
 * Returns the stream's stored error if it is errored, otherwise `undefined`.
 * @param {ReadableStream} stream
 * @returns {any}
 */
function getReadableStreamStoredError(stream: ReadableStream) {
  return stream[_state] === "errored" ? stream[_storedError] : undefined;
}

/**
 * @param {unknown} value
 * @returns {value is WritableStream}
 */
function isWritableStream(value: unknown): value is WritableStream {
  return !(
    typeof value !== "object" ||
    value === null ||
    !ReflectHas(value, _controller)
  );
}

/**
 * @param {WritableStream} stream
 * @returns {boolean}
 */
function isWritableStreamLocked(stream: WritableStream): boolean {
  if (stream[_writer] === undefined) {
    return false;
  }
  return true;
}
/**
 * @template T
 * @param {{ [_queue]: Queue<T | typeof _close>, [_queueTotalSize]: number }} container
 * @returns {T | typeof _close}
 */
function peekQueueValue<T>(container: {
  [_queue]: Queue<T | typeof _close>;
  [_queueTotalSize]: number;
}): T | typeof _close {
  assert(container[_queue] && typeof container[_queueTotalSize] === "number");
  assert(container[_queue].size);
  return container[_queue].peek()!;
}

/**
 * @param {ReadableByteStreamController} controller
 * @returns {void}
 */
function readableByteStreamControllerCallPullIfNeeded(
  controller: ReadableByteStreamController,
): void {
  const shouldPull = readableByteStreamControllerShouldCallPull(controller);
  if (!shouldPull) {
    return;
  }
  if (controller[_pulling]) {
    controller[_pullAgain] = true;
    return;
  }
  assert(controller[_pullAgain] === false);
  controller[_pulling] = true;
  /** @type {Promise<void>} */
  const pullPromise: Promise<void> | undefined =
    controller[_pullAlgorithm](controller);
  if (pullPromise === undefined) {
    // See readableStreamDefaultControllerCallPullIfNeeded: synchronous
    // internal pull algorithms return undefined and run the "upon
    // fulfillment" steps synchronously.
    controller[_pulling] = false;
    if (controller[_pullAgain]) {
      controller[_pullAgain] = false;
      readableByteStreamControllerCallPullIfNeeded(controller);
    }
    return;
  }
  // See readableStreamDefaultControllerCallPullIfNeeded: reaction handlers
  // are created once per controller instead of per pull.
  if (controller[_onPullFulfilled] === undefined) {
    controller[_onPullFulfilled] = () => {
      try {
        controller[_pulling] = false;
        if (controller[_pullAgain]) {
          controller[_pullAgain] = false;
          readableByteStreamControllerCallPullIfNeeded(controller);
        }
      } catch (e) {
        rethrowAssertionErrorRejection(e);
      }
    };
    controller[_onPullRejected] = (e) => {
      try {
        readableByteStreamControllerError(controller, e);
      } catch (err) {
        rethrowAssertionErrorRejection(err);
      }
    };
  }
  PromisePrototypeThen(
    pullPromise,
    controller[_onPullFulfilled],
    controller[_onPullRejected],
  );
}

/**
 * @param {ReadableByteStreamController} controller
 * @returns {void}
 */
function readableByteStreamControllerClearAlgorithms(
  controller: ReadableByteStreamController,
): void {
  controller[_pullAlgorithm] = undefined as never;
  controller[_cancelAlgorithm] = undefined as never;
  controller[_underlyingSource] = undefined;
  controller[_underlyingSourceDict] = undefined;
}

/**
 * @param {ReadableByteStreamController} controller
 * @param {any} e
 */
function readableByteStreamControllerError(
  controller: ReadableByteStreamController,
  e: unknown,
) {
  /** @type {ReadableStream<ArrayBuffer>} */
  const stream = controller[_stream];
  if (stream[_state] !== "readable") {
    return;
  }
  readableByteStreamControllerClearPendingPullIntos(controller);
  resetQueue(controller);
  readableByteStreamControllerClearAlgorithms(controller);
  readableStreamError(stream, e);
}

/**
 * @param {ReadableByteStreamController} controller
 * @returns {void}
 */
function readableByteStreamControllerClearPendingPullIntos(
  controller: ReadableByteStreamController,
): void {
  readableByteStreamControllerInvalidateBYOBRequest(controller);
  controller[_pendingPullIntos] = new Queue();
}

/**
 * @param {ReadableByteStreamController} controller
 * @returns {void}
 */
function readableByteStreamControllerClose(
  controller: ReadableByteStreamController,
): void {
  /** @type {ReadableStream<ArrayBuffer>} */
  const stream = controller[_stream];
  if (controller[_closeRequested] || stream[_state] !== "readable") {
    return;
  }
  if (controller[_queueTotalSize] > 0) {
    controller[_closeRequested] = true;
    return;
  }
  if (controller[_pendingPullIntos].size !== 0) {
    const firstPendingPullInto = controller[_pendingPullIntos].peek()!;
    if (
      firstPendingPullInto.bytesFilled % firstPendingPullInto.elementSize !==
      0
    ) {
      const e = new TypeError(
        "Insufficient bytes to fill elements in the given buffer",
      );
      readableByteStreamControllerError(controller, e);
      throw e;
    }
  }
  readableByteStreamControllerClearAlgorithms(controller);
  readableStreamClose(stream);
}

/**
 * @param {ReadableByteStreamController} controller
 * @param {ArrayBufferView} chunk
 */
function readableByteStreamControllerEnqueue(
  controller: ReadableByteStreamController,
  chunk: ArrayBufferView,
) {
  /** @type {ReadableStream<ArrayBuffer>} */
  const stream = controller[_stream];
  if (controller[_closeRequested] || stream[_state] !== "readable") {
    return;
  }

  let buffer, byteLength, byteOffset;
  if (isTypedArray(chunk)) {
    buffer = TypedArrayPrototypeGetBuffer(chunk as Uint8Array);
    byteLength = TypedArrayPrototypeGetByteLength(chunk as Uint8Array);
    byteOffset = TypedArrayPrototypeGetByteOffset(chunk as Uint8Array);
  } else {
    buffer = DataViewPrototypeGetBuffer(chunk as DataView);
    byteLength = DataViewPrototypeGetByteLength(chunk as DataView);
    byteOffset = DataViewPrototypeGetByteOffset(chunk as DataView);
  }

  if (isDetachedBuffer(buffer)) {
    throw new TypeError("Chunk's buffer is detached and so cannot be enqueued");
  }
  const transferredBuffer = ArrayBufferPrototypeTransferToFixedLength(
    buffer as ArrayBuffer,
  );
  if (controller[_pendingPullIntos].size !== 0) {
    const firstPendingPullInto = controller[_pendingPullIntos].peek()!;
    // eslint-disable-next-line deno-internal/prefer-primordials -- pull-into descriptor/queue entry is an internal plain record; this is a data property, not the TypedArray getter the rule targets
    if (isDetachedBuffer(firstPendingPullInto.buffer)) {
      throw new TypeError(
        "The BYOB request's buffer has been detached and so cannot be filled with an enqueued chunk",
      );
    }
    readableByteStreamControllerInvalidateBYOBRequest(controller);
    firstPendingPullInto.buffer = ArrayBufferPrototypeTransferToFixedLength(
      // eslint-disable-next-line deno-internal/prefer-primordials -- pull-into descriptor/queue entry is an internal plain record; this is a data property, not the TypedArray getter the rule targets
      firstPendingPullInto.buffer as ArrayBuffer,
    );
    if (firstPendingPullInto.readerType === "none") {
      readableByteStreamControllerEnqueueDetachedPullIntoToQueue(
        controller,
        firstPendingPullInto,
      );
    }
  }
  if (readableStreamHasDefaultReader(stream)) {
    readableByteStreamControllerProcessReadRequestsUsingQueue(controller);
    if (readableStreamGetNumReadRequests(stream) === 0) {
      assert(controller[_pendingPullIntos].size === 0);
      readableByteStreamControllerEnqueueChunkToQueue(
        controller,
        transferredBuffer,
        byteOffset,
        byteLength,
      );
    } else {
      assert(controller[_queue].size === 0);
      if (controller[_pendingPullIntos].size !== 0) {
        assert(controller[_pendingPullIntos].peek()!.readerType === "default");
        readableByteStreamControllerShiftPendingPullInto(controller);
      }
      const transferredView = new Uint8Array(
        transferredBuffer,
        byteOffset,
        byteLength,
      );
      readableStreamFulfillReadRequest(stream, transferredView, false);
    }
  } else if (readableStreamHasBYOBReader(stream)) {
    readableByteStreamControllerEnqueueChunkToQueue(
      controller,
      transferredBuffer,
      byteOffset,
      byteLength,
    );
    readableByteStreamControllerProcessPullIntoDescriptorsUsingQueue(
      controller,
    );
  } else {
    assert(isReadableStreamLocked(stream) === false);
    readableByteStreamControllerEnqueueChunkToQueue(
      controller,
      transferredBuffer,
      byteOffset,
      byteLength,
    );
  }
  readableByteStreamControllerCallPullIfNeeded(controller);
}

/**
 * @param {ReadableByteStreamController} controller
 * @param {ArrayBufferLike} buffer
 * @param {number} byteOffset
 * @param {number} byteLength
 * @returns {void}
 */
function readableByteStreamControllerEnqueueChunkToQueue(
  controller: ReadableByteStreamController,
  buffer: ArrayBufferLike,
  byteOffset: number,
  byteLength: number,
): void {
  controller[_queue].enqueue({ buffer, byteOffset, byteLength });
  controller[_queueTotalSize] += byteLength;
}

/**
 * @param {ReadableByteStreamController} controller
 * @param {ArrayBufferLike} buffer
 * @param {number} byteOffset
 * @param {number} byteLength
 * @returns {void}
 */
function readableByteStreamControllerEnqueueClonedChunkToQueue(
  controller: ReadableByteStreamController,
  buffer: ArrayBufferLike,
  byteOffset: number,
  byteLength: number,
): void {
  let cloneResult: ArrayBuffer | SharedArrayBuffer | undefined;
  try {
    if (isArrayBuffer(buffer)) {
      cloneResult = ArrayBufferPrototypeSlice(
        buffer,
        byteOffset,
        byteOffset + byteLength,
      );
    } else {
      cloneResult = SharedArrayBufferPrototypeSlice(
        buffer,
        byteOffset,
        byteOffset + byteLength,
      );
    }
  } catch (e) {
    readableByteStreamControllerError(controller, e);
  }
  readableByteStreamControllerEnqueueChunkToQueue(
    controller,
    cloneResult as ArrayBuffer,
    0,
    byteLength,
  );
}

/**
 * @param {ReadableByteStreamController} controller
 * @param {PullIntoDescriptor} pullIntoDescriptor
 * @returns {void}
 */
function readableByteStreamControllerEnqueueDetachedPullIntoToQueue(
  controller: ReadableByteStreamController,
  pullIntoDescriptor: PullIntoDescriptor,
): void {
  assert(pullIntoDescriptor.readerType === "none");
  if (pullIntoDescriptor.bytesFilled > 0) {
    readableByteStreamControllerEnqueueClonedChunkToQueue(
      controller,
      // eslint-disable-next-line deno-internal/prefer-primordials -- pull-into descriptor/queue entry is an internal plain record; this is a data property, not the TypedArray getter the rule targets
      pullIntoDescriptor.buffer,
      // eslint-disable-next-line deno-internal/prefer-primordials -- pull-into descriptor/queue entry is an internal plain record; this is a data property, not the TypedArray getter the rule targets
      pullIntoDescriptor.byteOffset,
      pullIntoDescriptor.bytesFilled,
    );
  }
  readableByteStreamControllerShiftPendingPullInto(controller);
}

/**
 * @param {ReadableByteStreamController} controller
 * @returns {ReadableStreamBYOBRequest | null}
 */
function readableByteStreamControllerGetBYOBRequest(
  controller: ReadableByteStreamController,
): ReadableStreamBYOBRequest | null {
  if (
    controller[_byobRequest] === null &&
    controller[_pendingPullIntos].size !== 0
  ) {
    const firstDescriptor = controller[_pendingPullIntos].peek()!;
    const view = new Uint8Array(
      // eslint-disable-next-line deno-internal/prefer-primordials -- pull-into descriptor/queue entry is an internal plain record; this is a data property, not the TypedArray getter the rule targets
      firstDescriptor.buffer,
      // eslint-disable-next-line deno-internal/prefer-primordials -- pull-into descriptor/queue entry is an internal plain record; this is a data property, not the TypedArray getter the rule targets
      firstDescriptor.byteOffset + firstDescriptor.bytesFilled,
      // eslint-disable-next-line deno-internal/prefer-primordials -- pull-into descriptor/queue entry is an internal plain record; this is a data property, not the TypedArray getter the rule targets
      firstDescriptor.byteLength - firstDescriptor.bytesFilled,
    );
    const byobRequest = new ReadableStreamBYOBRequest(_brand);
    byobRequest[_controller] = controller;
    byobRequest[_view] = view;
    controller[_byobRequest] = byobRequest;
  }
  return controller[_byobRequest];
}

/**
 * @param {ReadableByteStreamController} controller
 * @returns {number | null}
 */
function readableByteStreamControllerGetDesiredSize(
  controller: ReadableByteStreamController,
): number | null {
  const state = controller[_stream][_state];
  if (state === "errored") {
    return null;
  }
  if (state === "closed") {
    return 0;
  }
  return controller[_strategyHWM] - controller[_queueTotalSize];
}

/**
 * @param {{ [_queue]: any[], [_queueTotalSize]: number }} container
 * @returns {void}
 */
function resetQueue(container: {
  [_queue]: Queue<unknown>;
  [_queueTotalSize]: number;
}): void {
  container[_queue] = new Queue();
  container[_queueTotalSize] = 0;
}

/**
 * @param {ReadableByteStreamController} controller
 * @returns {void}
 */
function readableByteStreamControllerHandleQueueDrain(
  controller: ReadableByteStreamController,
): void {
  assert(controller[_stream][_state] === "readable");
  if (controller[_queueTotalSize] === 0 && controller[_closeRequested]) {
    readableByteStreamControllerClearAlgorithms(controller);
    readableStreamClose(controller[_stream]);
  } else {
    readableByteStreamControllerCallPullIfNeeded(controller);
  }
}

/**
 * @param {ReadableByteStreamController} controller
 * @returns {boolean}
 */
function readableByteStreamControllerShouldCallPull(
  controller: ReadableByteStreamController,
): boolean {
  /** @type {ReadableStream<ArrayBuffer>} */
  const stream = controller[_stream];
  if (
    stream[_state] !== "readable" ||
    controller[_closeRequested] ||
    !controller[_started]
  ) {
    return false;
  }
  if (
    readableStreamHasDefaultReader(stream) &&
    readableStreamGetNumReadRequests(stream) > 0
  ) {
    return true;
  }
  if (
    readableStreamHasBYOBReader(stream) &&
    readableStreamGetNumReadIntoRequests(stream) > 0
  ) {
    return true;
  }
  const desiredSize = readableByteStreamControllerGetDesiredSize(controller);
  assert(desiredSize !== null);
  return desiredSize > 0;
}

/**
 * @template R
 * @param {ReadableStream<R>} stream
 * @param {ReadRequest<R>} readRequest
 * @returns {void}
 */
function readableStreamAddReadRequest<R>(
  stream: ReadableStream<R>,
  readRequest: ReadRequest<R>,
): void {
  assert(isReadableStreamDefaultReader(stream[_reader]));
  assert(stream[_state] === "readable");
  stream[_reader][_readRequests].enqueue(readRequest);
}

/**
 * @param {ReadableStream} stream
 * @param {ReadIntoRequest} readRequest
 * @returns {void}
 */
function readableStreamAddReadIntoRequest(
  stream: ReadableStream,
  readRequest: ReadIntoRequest,
): void {
  assert(isReadableStreamBYOBReader(stream[_reader]));
  assert(stream[_state] === "readable" || stream[_state] === "closed");
  stream[_reader][_readIntoRequests].enqueue(readRequest);
}

/**
 * @template R
 * @param {ReadableStream<R>} stream
 * @param {any=} reason
 * @returns {Promise<void>}
 */
function readableStreamCancel<R>(
  stream: ReadableStream<R>,
  reason?: unknown,
): Promise<void> {
  stream[_disturbed] = true;
  const state = stream[_state];
  if (state === "closed") {
    return PromiseResolve(undefined);
  }
  if (state === "errored") {
    return PromiseReject(stream[_storedError]);
  }
  readableStreamClose(stream);
  const reader = stream[_reader];
  if (reader !== undefined && isReadableStreamBYOBReader(reader)) {
    const readIntoRequests = reader[_readIntoRequests];
    reader[_readIntoRequests] = new Queue();
    while (readIntoRequests.size !== 0) {
      readIntoRequests.dequeue()!.closeSteps(undefined);
    }
  }
  /** @type {Promise<void>} */
  const sourceCancelPromise: Promise<void> =
    stream[_controller][_cancelSteps](reason);
  return PromisePrototypeThen(sourceCancelPromise, noop) as Promise<void>;
}

/**
 * @template R
 * @param {ReadableStream<R>} stream
 * @returns {void}
 */
function readableStreamClose<R>(stream: ReadableStream<R>): void {
  assert(stream[_state] === "readable");
  stream[_state] = "closed";
  stream[_isClosedPromise].resolve(undefined);
  /** @type {ReadableStreamDefaultReader<R> | undefined} */
  const reader = stream[_reader] as ReadableStreamDefaultReader<R> | undefined;
  if (!reader) {
    return;
  }
  if (isReadableStreamDefaultReader(reader)) {
    /** @type {Queue<ReadRequest<R>>} */
    const readRequests: Queue<ReadRequest<R>> = reader[_readRequests];
    while (readRequests.size !== 0) {
      const readRequest = readRequests.dequeue()!;
      readRequest.closeSteps();
    }
  }
  // This promise can be double resolved.
  // See: https://github.com/whatwg/streams/issues/1100
  reader[_closedPromise].resolve(undefined);
}

/**
 * @template R
 * @param {ReadableStream<R>} stream
 * @returns {void}
 */
function readableStreamDisturb<R>(stream: ReadableStream<R>): void {
  stream[_disturbed] = true;
}

/** @param {ReadableStreamDefaultController<unknown>} controller */
function readableStreamDefaultControllerCallPullIfNeeded<R>(
  controller: ReadableStreamDefaultController<R>,
) {
  const shouldPull = readableStreamDefaultcontrollerShouldCallPull(controller);
  if (shouldPull === false) {
    return;
  }
  if (controller[_pulling] === true) {
    controller[_pullAgain] = true;
    return;
  }
  assert(controller[_pullAgain] === false);
  controller[_pulling] = true;
  const pullPromise = controller[_pullAlgorithm](controller);
  if (pullPromise === undefined) {
    // The pull algorithm completed synchronously (internal algorithms
    // signal this by returning undefined instead of a resolved promise),
    // so the "upon fulfillment" steps run synchronously too: no promise,
    // no reaction, no microtask hop. The recursive call re-checks
    // shouldCallPull exactly like the async reaction would; termination
    // is guaranteed because each internal algorithm guards re-entry (the
    // tee reading flag, closeRequested for one-shot sources).
    controller[_pulling] = false;
    if ((controller[_pullAgain] as boolean) === true) {
      controller[_pullAgain] = false;
      readableStreamDefaultControllerCallPullIfNeeded(controller);
    }
    return;
  }
  // The reaction handlers are created once per controller (lazily, so
  // never-pulled streams don't pay for them) instead of per pull. They
  // include the assertion-rethrow wrapping that uponPromise() would
  // otherwise re-create on every call.
  if (controller[_onPullFulfilled] === undefined) {
    controller[_onPullFulfilled] = () => {
      try {
        controller[_pulling] = false;
        if (controller[_pullAgain] === true) {
          controller[_pullAgain] = false;
          readableStreamDefaultControllerCallPullIfNeeded(controller);
        }
      } catch (e) {
        rethrowAssertionErrorRejection(e);
      }
    };
    controller[_onPullRejected] = (e) => {
      try {
        readableStreamDefaultControllerError(controller, e);
      } catch (err) {
        rethrowAssertionErrorRejection(err);
      }
    };
  }
  PromisePrototypeThen(
    pullPromise,
    controller[_onPullFulfilled],
    controller[_onPullRejected],
  );
}

/**
 * @param {ReadableStreamDefaultController<unknown>} controller
 * @returns {boolean}
 */
function readableStreamDefaultControllerCanCloseOrEnqueue<R>(
  controller: ReadableStreamDefaultController<R>,
): boolean {
  const state = controller[_stream][_state];
  return controller[_closeRequested] === false && state === "readable";
}

/** @param {ReadableStreamDefaultController<unknown>} controller */
function readableStreamDefaultControllerClearAlgorithms<R>(
  controller: ReadableStreamDefaultController<R>,
) {
  controller[_pullAlgorithm] = undefined as never;
  controller[_cancelAlgorithm] = undefined as never;
  controller[_strategySizeAlgorithm] = undefined as never;
  controller[_underlyingSource] = undefined;
  controller[_underlyingSourceDict] = undefined;
}

/** @param {ReadableStreamDefaultController<unknown>} controller */
function readableStreamDefaultControllerClose<R>(
  controller: ReadableStreamDefaultController<R>,
) {
  if (readableStreamDefaultControllerCanCloseOrEnqueue(controller) === false) {
    return;
  }
  const stream = controller[_stream];
  controller[_closeRequested] = true;
  if (controller[_queue].size === 0) {
    readableStreamDefaultControllerClearAlgorithms(controller);
    readableStreamClose(stream);
  }
}

/**
 * @template R
 * @param {ReadableStreamDefaultController<R>} controller
 * @param {R} chunk
 * @returns {void}
 */
function readableStreamDefaultControllerEnqueue<R>(
  controller: ReadableStreamDefaultController<R>,
  chunk: R,
): void {
  if (readableStreamDefaultControllerCanCloseOrEnqueue(controller) === false) {
    return;
  }
  const stream = controller[_stream];
  if (
    isReadableStreamLocked(stream) === true &&
    readableStreamGetNumReadRequests(stream) > 0
  ) {
    readableStreamFulfillReadRequest(stream, chunk, false);
  } else {
    let chunkSize;
    if (controller[_strategySizeAlgorithm] === defaultSizeAlgorithm) {
      chunkSize = 1;
    } else {
      try {
        chunkSize = controller[_strategySizeAlgorithm](chunk);
      } catch (e) {
        readableStreamDefaultControllerError(controller, e);
        throw e;
      }
    }

    try {
      enqueueValueWithSize(controller, chunk, chunkSize);
    } catch (e) {
      readableStreamDefaultControllerError(controller, e);
      throw e;
    }
  }
  readableStreamDefaultControllerCallPullIfNeeded(controller);
}

/**
 * @param {ReadableStreamDefaultController<unknown>} controller
 * @param {any} e
 */
function readableStreamDefaultControllerError<R>(
  controller: ReadableStreamDefaultController<R>,
  e: unknown,
) {
  const stream = controller[_stream];
  if (stream[_state] !== "readable") {
    return;
  }
  resetQueue(controller);
  readableStreamDefaultControllerClearAlgorithms(controller);
  readableStreamError(stream, e);
}

/**
 * @param {ReadableStreamDefaultController<unknown>} controller
 * @returns {number | null}
 */
function readableStreamDefaultControllerGetDesiredSize<R>(
  controller: ReadableStreamDefaultController<R>,
): number | null {
  const state = controller[_stream][_state];
  if (state === "errored") {
    return null;
  }
  if (state === "closed") {
    return 0;
  }
  return controller[_strategyHWM] - controller[_queueTotalSize];
}

/** @param {ReadableStreamDefaultController} controller */
function readableStreamDefaultcontrollerHasBackpressure(
  controller: ReadableStreamDefaultController,
) {
  if (readableStreamDefaultcontrollerShouldCallPull(controller) === true) {
    return false;
  } else {
    return true;
  }
}

/**
 * @param {ReadableStreamDefaultController<unknown>} controller
 * @returns {boolean}
 */
function readableStreamDefaultcontrollerShouldCallPull<R>(
  controller: ReadableStreamDefaultController<R>,
): boolean {
  if (readableStreamDefaultControllerCanCloseOrEnqueue(controller) === false) {
    return false;
  }
  if (controller[_started] === false) {
    return false;
  }
  const stream = controller[_stream];
  if (
    isReadableStreamLocked(stream) &&
    readableStreamGetNumReadRequests(stream) > 0
  ) {
    return true;
  }
  const desiredSize = readableStreamDefaultControllerGetDesiredSize(controller);

  if (desiredSize! > 0) {
    return true;
  }
  assert(desiredSize !== null);
  return false;
}

/**
 * @param {ReadableStreamBYOBReader} reader
 * @param {ArrayBufferView} view
 * @param {number} min
 * @param {ReadIntoRequest} readIntoRequest
 * @returns {void}
 */
function readableStreamBYOBReaderRead(
  reader: ReadableStreamBYOBReader,
  view: ArrayBufferView,
  min: number,
  readIntoRequest: ReadIntoRequest,
): void {
  const stream = reader[_stream];
  assert(stream);
  stream[_disturbed] = true;
  if (stream[_state] === "errored") {
    readIntoRequest.errorSteps(stream[_storedError]);
  } else {
    readableByteStreamControllerPullInto(
      stream[_controller] as ReadableByteStreamController,
      view,
      min,
      readIntoRequest,
    );
  }
}

/**
 * @param {ReadableStreamBYOBReader} reader
 */
function readableStreamBYOBReaderRelease(reader: ReadableStreamBYOBReader) {
  readableStreamReaderGenericRelease(reader);
  const e = new TypeError("The reader was released.");
  readableStreamBYOBReaderErrorReadIntoRequests(reader, e);
}

/**
 * @param {ReadableStreamBYOBReader} reader
 * @param {any} e
 */
function readableStreamDefaultReaderErrorReadRequests(
  reader: ReadableStreamDefaultReader,
  e: unknown,
) {
  const readRequests = reader[_readRequests];
  while (readRequests.size !== 0) {
    const readRequest = readRequests.dequeue()!;
    readRequest.errorSteps(e);
  }
}

/**
 * @param {ReadableByteStreamController} controller
 */
function readableByteStreamControllerProcessPullIntoDescriptorsUsingQueue(
  controller: ReadableByteStreamController,
) {
  assert(!controller[_closeRequested]);
  while (controller[_pendingPullIntos].size !== 0) {
    if (controller[_queueTotalSize] === 0) {
      return;
    }
    const pullIntoDescriptor = controller[_pendingPullIntos].peek()!;
    if (
      readableByteStreamControllerFillPullIntoDescriptorFromQueue(
        controller,
        pullIntoDescriptor,
      )
    ) {
      readableByteStreamControllerShiftPendingPullInto(controller);
      readableByteStreamControllerCommitPullIntoDescriptor(
        controller[_stream],
        pullIntoDescriptor,
      );
    }
  }
}
/**
 * @param {ReadableByteStreamController} controller
 */
function readableByteStreamControllerProcessReadRequestsUsingQueue(
  controller: ReadableByteStreamController,
) {
  const reader = controller[_stream][_reader];
  assert(isReadableStreamDefaultReader(reader));
  while (reader[_readRequests].size !== 0) {
    if (controller[_queueTotalSize] === 0) {
      return;
    }
    const readRequest = reader[_readRequests].dequeue()!;
    readableByteStreamControllerFillReadRequestFromQueue(
      controller,
      readRequest,
    );
  }
}

/**
 * @param {ReadableByteStreamController} controller
 * @param {ArrayBufferView} view
 * @param {number} min
 * @param {ReadIntoRequest} readIntoRequest
 * @returns {void}
 */
function readableByteStreamControllerPullInto(
  controller: ReadableByteStreamController,
  view: ArrayBufferView,
  min: number,
  readIntoRequest: ReadIntoRequest,
): void {
  const stream = controller[_stream];

  let ctor: ViewConstructor;
  /** @type {number} */
  let elementSize: number;
  /** @type {ArrayBufferLike} */
  let buffer: ArrayBufferLike;
  /** @type {number} */
  let byteLength: number;
  /** @type {number} */
  let byteOffset: number;

  const tag = TypedArrayPrototypeGetSymbolToStringTag(view);
  if (tag === undefined) {
    ctor = DataView;
    elementSize = 1;
    buffer = DataViewPrototypeGetBuffer(view as DataView);
    byteLength = DataViewPrototypeGetByteLength(view as DataView);
    byteOffset = DataViewPrototypeGetByteOffset(view as DataView);
  } else {
    switch (tag) {
      case "Int8Array":
        ctor = Int8Array;
        break;
      case "Uint8Array":
        ctor = Uint8Array;
        break;
      case "Uint8ClampedArray":
        ctor = Uint8ClampedArray;
        break;
      case "Int16Array":
        ctor = Int16Array;
        break;
      case "Uint16Array":
        ctor = Uint16Array;
        break;
      case "Int32Array":
        ctor = Int32Array;
        break;
      case "Uint32Array":
        ctor = Uint32Array;
        break;
      case "Float16Array":
        // TODO(petamoriken): add Float16Array to primordials
        // prefer-primordials-typed-ignore-next-line -- Float16Array is not in primordials yet
        ctor = Float16Array;
        break;
      case "Float32Array":
        ctor = Float32Array;
        break;
      case "Float64Array":
        ctor = Float64Array;
        break;
      case "BigInt64Array":
        ctor = BigInt64Array;
        break;
      case "BigUint64Array":
        ctor = BigUint64Array;
        break;
      default:
        throw new TypeError("unreachable");
    }
    elementSize = ctor.BYTES_PER_ELEMENT!;
    buffer = TypedArrayPrototypeGetBuffer(view as Uint8Array);
    byteLength = TypedArrayPrototypeGetByteLength(view as Uint8Array);
    byteOffset = TypedArrayPrototypeGetByteOffset(view as Uint8Array);
  }

  const minimumFill = min * elementSize;
  assert(minimumFill >= 0 && minimumFill <= byteLength);
  assert(minimumFill % elementSize === 0);

  try {
    buffer = ArrayBufferPrototypeTransferToFixedLength(buffer as ArrayBuffer);
  } catch (e) {
    readIntoRequest.errorSteps(e);
    return;
  }

  /** @type {PullIntoDescriptor} */
  const pullIntoDescriptor: PullIntoDescriptor = {
    buffer,
    bufferByteLength: getArrayBufferByteLength(buffer),
    byteOffset,
    byteLength,
    bytesFilled: 0,
    minimumFill,
    elementSize,
    viewConstructor: ctor,
    readerType: "byob",
  };

  if (controller[_pendingPullIntos].size !== 0) {
    controller[_pendingPullIntos].enqueue(pullIntoDescriptor);
    readableStreamAddReadIntoRequest(stream, readIntoRequest);
    return;
  }
  if (stream[_state] === "closed") {
    const emptyView = new ctor(
      // eslint-disable-next-line deno-internal/prefer-primordials -- pull-into descriptor/queue entry is an internal plain record; this is a data property, not the TypedArray getter the rule targets
      pullIntoDescriptor.buffer,
      // eslint-disable-next-line deno-internal/prefer-primordials -- pull-into descriptor/queue entry is an internal plain record; this is a data property, not the TypedArray getter the rule targets
      pullIntoDescriptor.byteOffset,
      0,
    );
    readIntoRequest.closeSteps(emptyView);
    return;
  }
  if (controller[_queueTotalSize] > 0) {
    if (
      readableByteStreamControllerFillPullIntoDescriptorFromQueue(
        controller,
        pullIntoDescriptor,
      )
    ) {
      const filledView =
        readableByteStreamControllerConvertPullIntoDescriptor(
          pullIntoDescriptor,
        );
      readableByteStreamControllerHandleQueueDrain(controller);
      readIntoRequest.chunkSteps(filledView);
      return;
    }
    if (controller[_closeRequested]) {
      const e = new TypeError(
        "Insufficient bytes to fill elements in the given buffer",
      );
      readableByteStreamControllerError(controller, e);
      readIntoRequest.errorSteps(e);
      return;
    }
  }
  controller[_pendingPullIntos].enqueue(pullIntoDescriptor);
  readableStreamAddReadIntoRequest(stream, readIntoRequest);
  readableByteStreamControllerCallPullIfNeeded(controller);
}

/**
 * @param {ReadableByteStreamController} controller
 * @param {number} bytesWritten
 * @returns {void}
 */
function readableByteStreamControllerRespond(
  controller: ReadableByteStreamController,
  bytesWritten: number,
): void {
  assert(controller[_pendingPullIntos].size !== 0);
  const firstDescriptor = controller[_pendingPullIntos].peek()!;
  const state = controller[_stream][_state];
  if (state === "closed") {
    if (bytesWritten !== 0) {
      throw new TypeError(
        `"bytesWritten" must be 0 when calling respond() on a closed stream: received ${bytesWritten}`,
      );
    }
  } else {
    assert(state === "readable");
    if (bytesWritten === 0) {
      throw new TypeError(
        '"bytesWritten" must be greater than 0 when calling respond() on a readable stream',
      );
    }
    if (
      firstDescriptor.bytesFilled + bytesWritten >
      // eslint-disable-next-line deno-internal/prefer-primordials -- pull-into descriptor/queue entry is an internal plain record; this is a data property, not the TypedArray getter the rule targets
      firstDescriptor.byteLength
    ) {
      throw new RangeError('"bytesWritten" out of range');
    }
  }
  firstDescriptor.buffer = ArrayBufferPrototypeTransferToFixedLength(
    // eslint-disable-next-line deno-internal/prefer-primordials -- pull-into descriptor/queue entry is an internal plain record; this is a data property, not the TypedArray getter the rule targets
    firstDescriptor.buffer as ArrayBuffer,
  );
  readableByteStreamControllerRespondInternal(controller, bytesWritten);
}

/**
 * @param {ReadableByteStreamController} controller
 * @param {number} bytesWritten
 * @param {PullIntoDescriptor} pullIntoDescriptor
 * @returns {void}
 */
function readableByteStreamControllerRespondInReadableState(
  controller: ReadableByteStreamController,
  bytesWritten: number,
  pullIntoDescriptor: PullIntoDescriptor,
): void {
  assert(
    pullIntoDescriptor.bytesFilled + bytesWritten <=
      // eslint-disable-next-line deno-internal/prefer-primordials -- pull-into descriptor/queue entry is an internal plain record; this is a data property, not the TypedArray getter the rule targets
      pullIntoDescriptor.byteLength,
  );
  readableByteStreamControllerFillHeadPullIntoDescriptor(
    controller,
    bytesWritten,
    pullIntoDescriptor,
  );
  if (pullIntoDescriptor.readerType === "none") {
    readableByteStreamControllerEnqueueDetachedPullIntoToQueue(
      controller,
      pullIntoDescriptor,
    );
    readableByteStreamControllerProcessPullIntoDescriptorsUsingQueue(
      controller,
    );
    return;
  }
  if (pullIntoDescriptor.bytesFilled < pullIntoDescriptor.minimumFill) {
    return;
  }
  readableByteStreamControllerShiftPendingPullInto(controller);
  const remainderSize =
    pullIntoDescriptor.bytesFilled % pullIntoDescriptor.elementSize;
  if (remainderSize > 0) {
    // eslint-disable-next-line deno-internal/prefer-primordials -- pull-into descriptor/queue entry is an internal plain record; this is a data property, not the TypedArray getter the rule targets
    const end = pullIntoDescriptor.byteOffset + pullIntoDescriptor.bytesFilled;
    readableByteStreamControllerEnqueueClonedChunkToQueue(
      controller,
      // eslint-disable-next-line deno-internal/prefer-primordials -- pull-into descriptor/queue entry is an internal plain record; this is a data property, not the TypedArray getter the rule targets
      pullIntoDescriptor.buffer,
      end - remainderSize,
      remainderSize,
    );
  }
  pullIntoDescriptor.bytesFilled -= remainderSize;
  readableByteStreamControllerCommitPullIntoDescriptor(
    controller[_stream],
    pullIntoDescriptor,
  );
  readableByteStreamControllerProcessPullIntoDescriptorsUsingQueue(controller);
}

/**
 * @param {ReadableByteStreamController} controller
 * @param {number} bytesWritten
 * @returns {void}
 */
function readableByteStreamControllerRespondInternal(
  controller: ReadableByteStreamController,
  bytesWritten: number,
): void {
  const firstDescriptor = controller[_pendingPullIntos].peek()!;
  // eslint-disable-next-line deno-internal/prefer-primordials -- pull-into descriptor/queue entry is an internal plain record; this is a data property, not the TypedArray getter the rule targets
  assert(canTransferArrayBuffer(firstDescriptor.buffer));
  readableByteStreamControllerInvalidateBYOBRequest(controller);
  const state = controller[_stream][_state];
  if (state === "closed") {
    assert(bytesWritten === 0);
    readableByteStreamControllerRespondInClosedState(
      controller,
      firstDescriptor,
    );
  } else {
    assert(state === "readable");
    assert(bytesWritten > 0);
    readableByteStreamControllerRespondInReadableState(
      controller,
      bytesWritten,
      firstDescriptor,
    );
  }
  readableByteStreamControllerCallPullIfNeeded(controller);
}

/**
 * @param {ReadableByteStreamController} controller
 */
function readableByteStreamControllerInvalidateBYOBRequest(
  controller: ReadableByteStreamController,
) {
  if (controller[_byobRequest] === null) {
    return;
  }
  controller[_byobRequest][_controller] = undefined as never;
  controller[_byobRequest][_view] = null;
  controller[_byobRequest] = null;
}

/**
 * @param {ReadableByteStreamController} controller
 * @param {PullIntoDescriptor} firstDescriptor
 */
function readableByteStreamControllerRespondInClosedState(
  controller: ReadableByteStreamController,
  firstDescriptor: PullIntoDescriptor,
) {
  assert(firstDescriptor.bytesFilled % firstDescriptor.elementSize === 0);
  if (firstDescriptor.readerType === "none") {
    readableByteStreamControllerShiftPendingPullInto(controller);
  }
  const stream = controller[_stream];
  if (readableStreamHasBYOBReader(stream)) {
    while (readableStreamGetNumReadIntoRequests(stream) > 0) {
      const pullIntoDescriptor =
        readableByteStreamControllerShiftPendingPullInto(controller);
      readableByteStreamControllerCommitPullIntoDescriptor(
        stream,
        pullIntoDescriptor,
      );
    }
  }
}

/**
 * @template R
 * @param {ReadableStream<R>} stream
 * @param {PullIntoDescriptor} pullIntoDescriptor
 */
function readableByteStreamControllerCommitPullIntoDescriptor(
  stream: ReadableStream<ArrayBufferView>,
  pullIntoDescriptor: PullIntoDescriptor,
) {
  assert(stream[_state] !== "errored");
  assert(pullIntoDescriptor.readerType !== "none");
  let done = false;
  if (stream[_state] === "closed") {
    assert(
      pullIntoDescriptor.bytesFilled % pullIntoDescriptor.elementSize === 0,
    );
    done = true;
  }
  const filledView =
    readableByteStreamControllerConvertPullIntoDescriptor(pullIntoDescriptor);
  if (pullIntoDescriptor.readerType === "default") {
    readableStreamFulfillReadRequest(stream, filledView, done);
  } else {
    assert(pullIntoDescriptor.readerType === "byob");
    readableStreamFulfillReadIntoRequest(stream, filledView, done);
  }
}

/**
 * @param {ReadableByteStreamController} controller
 * @param {ArrayBufferView} view
 */
function readableByteStreamControllerRespondWithNewView(
  controller: ReadableByteStreamController,
  view: ArrayBufferView,
) {
  assert(controller[_pendingPullIntos].size !== 0);

  let buffer, byteLength, byteOffset;
  if (isTypedArray(view)) {
    buffer = TypedArrayPrototypeGetBuffer(view as Uint8Array);
    byteLength = TypedArrayPrototypeGetByteLength(view as Uint8Array);
    byteOffset = TypedArrayPrototypeGetByteOffset(view as Uint8Array);
  } else {
    buffer = DataViewPrototypeGetBuffer(view as DataView);
    byteLength = DataViewPrototypeGetByteLength(view as DataView);
    byteOffset = DataViewPrototypeGetByteOffset(view as DataView);
  }

  assert(!isDetachedBuffer(buffer));
  const firstDescriptor = controller[_pendingPullIntos].peek()!;
  const state = controller[_stream][_state];
  if (state === "closed") {
    if (byteLength !== 0) {
      throw new TypeError(
        `The view's length must be 0 when calling respondWithNewView() on a closed stream: received ${byteLength}`,
      );
    }
  } else {
    assert(state === "readable");
    if (byteLength === 0) {
      throw new TypeError(
        "The view's length must be greater than 0 when calling respondWithNewView() on a readable stream",
      );
    }
  }
  // eslint-disable-next-line deno-internal/prefer-primordials -- pull-into descriptor/queue entry is an internal plain record; this is a data property, not the TypedArray getter the rule targets
  if (firstDescriptor.byteOffset + firstDescriptor.bytesFilled !== byteOffset) {
    throw new RangeError(
      "The region specified by view does not match byobRequest",
    );
  }
  if (firstDescriptor.bufferByteLength !== getArrayBufferByteLength(buffer)) {
    throw new RangeError(
      "The buffer of view has different capacity than byobRequest",
    );
  }
  // eslint-disable-next-line deno-internal/prefer-primordials -- pull-into descriptor/queue entry is an internal plain record; this is a data property, not the TypedArray getter the rule targets
  if (firstDescriptor.bytesFilled + byteLength > firstDescriptor.byteLength) {
    throw new RangeError(
      "The region specified by view is larger than byobRequest",
    );
  }
  firstDescriptor.buffer = ArrayBufferPrototypeTransferToFixedLength(
    buffer as ArrayBuffer,
  );
  readableByteStreamControllerRespondInternal(controller, byteLength);
}

/**
 * @param {ReadableByteStreamController} controller
 * @returns {PullIntoDescriptor}
 */
function readableByteStreamControllerShiftPendingPullInto(
  controller: ReadableByteStreamController,
): PullIntoDescriptor {
  assert(controller[_byobRequest] === null);
  return controller[_pendingPullIntos].dequeue()!;
}

/**
 * @param {ReadableByteStreamController} controller
 * @param {PullIntoDescriptor} pullIntoDescriptor
 * @returns {boolean}
 */
function readableByteStreamControllerFillPullIntoDescriptorFromQueue(
  controller: ReadableByteStreamController,
  pullIntoDescriptor: PullIntoDescriptor,
): boolean {
  const maxBytesToCopy = MathMin(
    controller[_queueTotalSize],
    // eslint-disable-next-line deno-internal/prefer-primordials -- pull-into descriptor/queue entry is an internal plain record; this is a data property, not the TypedArray getter the rule targets
    pullIntoDescriptor.byteLength - pullIntoDescriptor.bytesFilled,
  );
  const maxBytesFilled = pullIntoDescriptor.bytesFilled + maxBytesToCopy;
  let totalBytesToCopyRemaining = maxBytesToCopy;
  let ready = false;
  assert(pullIntoDescriptor.bytesFilled < pullIntoDescriptor.minimumFill);
  const maxAlignedBytes =
    maxBytesFilled - (maxBytesFilled % pullIntoDescriptor.elementSize);
  if (maxAlignedBytes >= pullIntoDescriptor.minimumFill) {
    totalBytesToCopyRemaining =
      maxAlignedBytes - pullIntoDescriptor.bytesFilled;
    ready = true;
  }
  const queue = controller[_queue];
  while (totalBytesToCopyRemaining > 0) {
    const headOfQueue = queue.peek()!;
    const bytesToCopy = MathMin(
      totalBytesToCopyRemaining,
      // eslint-disable-next-line deno-internal/prefer-primordials -- pull-into descriptor/queue entry is an internal plain record; this is a data property, not the TypedArray getter the rule targets
      headOfQueue.byteLength,
    );
    const destStart =
      // eslint-disable-next-line deno-internal/prefer-primordials -- pull-into descriptor/queue entry is an internal plain record; this is a data property, not the TypedArray getter the rule targets
      pullIntoDescriptor.byteOffset + pullIntoDescriptor.bytesFilled;

    const destBuffer = new Uint8Array(
      // eslint-disable-next-line deno-internal/prefer-primordials -- pull-into descriptor/queue entry is an internal plain record; this is a data property, not the TypedArray getter the rule targets
      pullIntoDescriptor.buffer,
      destStart,
      bytesToCopy,
    );
    const srcBuffer = new Uint8Array(
      // eslint-disable-next-line deno-internal/prefer-primordials -- pull-into descriptor/queue entry is an internal plain record; this is a data property, not the TypedArray getter the rule targets
      headOfQueue.buffer,
      // eslint-disable-next-line deno-internal/prefer-primordials -- pull-into descriptor/queue entry is an internal plain record; this is a data property, not the TypedArray getter the rule targets
      headOfQueue.byteOffset,
      bytesToCopy,
    );
    TypedArrayPrototypeSet(destBuffer, srcBuffer);

    // eslint-disable-next-line deno-internal/prefer-primordials -- pull-into descriptor/queue entry is an internal plain record; this is a data property, not the TypedArray getter the rule targets
    if (headOfQueue.byteLength === bytesToCopy) {
      queue.dequeue();
    } else {
      headOfQueue.byteOffset += bytesToCopy;
      headOfQueue.byteLength -= bytesToCopy;
    }
    controller[_queueTotalSize] -= bytesToCopy;
    readableByteStreamControllerFillHeadPullIntoDescriptor(
      controller,
      bytesToCopy,
      pullIntoDescriptor,
    );
    totalBytesToCopyRemaining -= bytesToCopy;
  }
  if (!ready) {
    assert(controller[_queueTotalSize] === 0);
    assert(pullIntoDescriptor.bytesFilled > 0);
    assert(pullIntoDescriptor.bytesFilled < pullIntoDescriptor.minimumFill);
  }
  return ready;
}

/**
 * @param {ReadableByteStreamController} controller
 * @param {ReadRequest} readRequest
 * @returns {void}
 */
function readableByteStreamControllerFillReadRequestFromQueue(
  controller: ReadableByteStreamController,
  readRequest: ReadRequest,
): void {
  assert(controller[_queueTotalSize] > 0);
  const entry = controller[_queue].dequeue()!;
  // eslint-disable-next-line deno-internal/prefer-primordials -- pull-into descriptor/queue entry is an internal plain record; this is a data property, not the TypedArray getter the rule targets
  controller[_queueTotalSize] -= entry.byteLength;
  readableByteStreamControllerHandleQueueDrain(controller);
  const view = new Uint8Array(
    // eslint-disable-next-line deno-internal/prefer-primordials -- pull-into descriptor/queue entry is an internal plain record; this is a data property, not the TypedArray getter the rule targets
    entry.buffer,
    // eslint-disable-next-line deno-internal/prefer-primordials -- pull-into descriptor/queue entry is an internal plain record; this is a data property, not the TypedArray getter the rule targets
    entry.byteOffset,
    // eslint-disable-next-line deno-internal/prefer-primordials -- pull-into descriptor/queue entry is an internal plain record; this is a data property, not the TypedArray getter the rule targets
    entry.byteLength,
  );
  readRequest.chunkSteps(view);
}

/**
 * @param {ReadableByteStreamController} controller
 * @param {number} size
 * @param {PullIntoDescriptor} pullIntoDescriptor
 * @returns {void}
 */
function readableByteStreamControllerFillHeadPullIntoDescriptor(
  controller: ReadableByteStreamController,
  size: number,
  pullIntoDescriptor: PullIntoDescriptor,
): void {
  assert(
    controller[_pendingPullIntos].size === 0 ||
      controller[_pendingPullIntos].peek() === pullIntoDescriptor,
  );
  assert(controller[_byobRequest] === null);
  pullIntoDescriptor.bytesFilled += size;
}

/**
 * @param {PullIntoDescriptor} pullIntoDescriptor
 * @returns {ArrayBufferView}
 */
function readableByteStreamControllerConvertPullIntoDescriptor(
  pullIntoDescriptor: PullIntoDescriptor,
): ArrayBufferView {
  const bytesFilled = pullIntoDescriptor.bytesFilled;
  const elementSize = pullIntoDescriptor.elementSize;
  // eslint-disable-next-line deno-internal/prefer-primordials -- pull-into descriptor/queue entry is an internal plain record; this is a data property, not the TypedArray getter the rule targets
  assert(bytesFilled <= pullIntoDescriptor.byteLength);
  assert(bytesFilled % elementSize === 0);
  const buffer = ArrayBufferPrototypeTransferToFixedLength(
    // eslint-disable-next-line deno-internal/prefer-primordials -- pull-into descriptor/queue entry is an internal plain record; this is a data property, not the TypedArray getter the rule targets
    pullIntoDescriptor.buffer as ArrayBuffer,
  );
  return new pullIntoDescriptor.viewConstructor(
    buffer,
    // eslint-disable-next-line deno-internal/prefer-primordials -- pull-into descriptor/queue entry is an internal plain record; this is a data property, not the TypedArray getter the rule targets
    pullIntoDescriptor.byteOffset,
    bytesFilled / elementSize,
  );
}

/**
 * @template R
 * @param {ReadableStreamDefaultReader<R>} reader
 * @param {ReadRequest<R>} readRequest
 * @returns {void}
 */
function readableStreamDefaultReaderRead<R>(
  reader: ReadableStreamDefaultReader<R>,
  readRequest: ReadRequest<R>,
): void {
  const stream = reader[_stream];
  assert(stream);
  stream[_disturbed] = true;
  const state = stream[_state];
  if (state === "closed") {
    readRequest.closeSteps();
  } else if (state === "errored") {
    readRequest.errorSteps(stream[_storedError]);
  } else {
    assert(state === "readable");
    stream[_controller][_pullSteps](readRequest);
  }
}

/**
 * @template R
 * @param {ReadableStreamDefaultReader<R>} reader
 */
function readableStreamDefaultReaderRelease<R>(
  reader: ReadableStreamDefaultReader<R>,
) {
  readableStreamReaderGenericRelease(reader);
  const e = new TypeError("The reader was released.");
  readableStreamDefaultReaderErrorReadRequests(reader, e);
}

/**
 * @template R
 * @param {ReadableStream<R>} stream
 * @param {any} e
 */
function readableStreamError<R>(stream: ReadableStream<R>, e: unknown) {
  assert(stream[_state] === "readable");
  stream[_state] = "errored";
  stream[_storedError] = e;
  stream[_isClosedPromise].reject(e);
  setPromiseIsHandledToTrue(stream[_isClosedPromise].promise);
  /** @type {ReadableStreamDefaultReader<R> | undefined} */
  const reader = stream[_reader] as ReadableStreamDefaultReader<R> | undefined;
  if (reader === undefined) {
    return;
  }
  /** @type {Deferred<void>} */
  const closedPromise: Deferred<void> = reader[_closedPromise];
  closedPromise.reject(e);
  setPromiseIsHandledToTrue(closedPromise.promise);
  if (isReadableStreamDefaultReader(reader)) {
    readableStreamDefaultReaderErrorReadRequests(reader, e);
  } else {
    assert(isReadableStreamBYOBReader(reader));
    readableStreamBYOBReaderErrorReadIntoRequests(reader, e);
  }
}

/**
 * @template R
 * @param {ReadableStream<R>} stream
 * @param {R} chunk
 * @param {boolean} done
 */
function readableStreamFulfillReadIntoRequest(
  stream: ReadableStream,
  chunk: ArrayBufferView,
  done: boolean,
) {
  assert(readableStreamHasBYOBReader(stream));
  const reader = stream[_reader] as ReadableStreamBYOBReader;
  assert(reader[_readIntoRequests].size !== 0);
  /** @type {ReadIntoRequest} */
  const readIntoRequest: ReadIntoRequest = reader[_readIntoRequests].dequeue()!;
  if (done) {
    readIntoRequest.closeSteps(chunk);
  } else {
    readIntoRequest.chunkSteps(chunk);
  }
}

/**
 * @template R
 * @param {ReadableStream<R>} stream
 * @param {R} chunk
 * @param {boolean} done
 */
function readableStreamFulfillReadRequest<R>(
  stream: ReadableStream<R>,
  chunk: R,
  done: boolean,
) {
  assert(readableStreamHasDefaultReader(stream) === true);
  /** @type {ReadableStreamDefaultReader<R>} */
  const reader = stream[_reader] as ReadableStreamDefaultReader<R>;
  assert(reader[_readRequests].size);
  /** @type {ReadRequest<R>} */
  const readRequest: ReadRequest<R> = reader[_readRequests].dequeue()!;
  if (done) {
    readRequest.closeSteps();
  } else {
    readRequest.chunkSteps(chunk);
  }
}

/**
 * @param {ReadableStream} stream
 * @return {number}
 */
function readableStreamGetNumReadIntoRequests(stream: ReadableStream): number {
  assert(readableStreamHasBYOBReader(stream) === true);
  return (stream[_reader] as ReadableStreamBYOBReader)[_readIntoRequests].size;
}

/**
 * @param {ReadableStream} stream
 * @return {number}
 */
function readableStreamGetNumReadRequests(stream: ReadableStream): number {
  assert(readableStreamHasDefaultReader(stream) === true);
  return (stream[_reader] as ReadableStreamDefaultReader)[_readRequests].size;
}

/**
 * @param {ReadableStream} stream
 * @returns {boolean}
 */
function readableStreamHasBYOBReader(stream: ReadableStream): boolean {
  const reader = stream[_reader];
  if (reader === undefined) {
    return false;
  }
  if (isReadableStreamBYOBReader(reader)) {
    return true;
  }
  return false;
}

/**
 * @param {ReadableStream} stream
 * @returns {boolean}
 */
function readableStreamHasDefaultReader(stream: ReadableStream): boolean {
  const reader = stream[_reader];
  if (reader === undefined) {
    return false;
  }
  if (isReadableStreamDefaultReader(reader)) {
    return true;
  }
  return false;
}

/**
 * Fast path for `readableStreamPipeTo` when both the source and the sink are
 * backed by a `deno_core::Resource`. The entire byte pump happens in Rust via
 * `op_pipe`, avoiding a copy of every chunk into and back out of JavaScript.
 * Close / abort / cancel semantics are handled here to match the generic
 * algorithm.
 *
 * When a `signal` is supplied it is wired to a `deno_core` cancel handle so an
 * abort mid-pump unblocks `op_pipe` promptly; the aborted transfer then tears
 * down both ends with `signal.reason`, honoring the prevent* flags.
 *
 * @param {ReadableStream} source
 * @param {WritableStream} dest
 * @param {{ rid: number }} srcBacking
 * @param {{ rid: number }} dstBacking
 * @param {boolean} preventClose
 * @param {boolean} preventAbort
 * @param {boolean} preventCancel
 * @param {AbortSignal=} signal
 */
async function fastPipeTo(
  source: ReadableStream,
  dest: WritableStream,
  srcBacking: { rid: number },
  dstBacking: { rid: number },
  preventClose: boolean,
  preventAbort: boolean,
  preventCancel: boolean,
  signal?: AbortSignal,
) {
  // Lock both streams for the duration of the transfer, matching the
  // preconditions of the generic algorithm. We never issue reads/writes
  // through these handles; the byte pump happens entirely in `op_pipe`.
  const reader = acquireReadableStreamDefaultReader(source);
  const writer = acquireWritableStreamDefaultWriter(dest);
  source[_disturbed] = true;

  // Wire the abort signal (if any) to a cancel handle that `op_pipe` races its
  // reads/writes against. The caller guarantees `signal` is not already aborted.
  let cancelRid: number | undefined;
  let abortHandler;
  if (signal !== undefined) {
    cancelRid = core.createCancelHandle();
    abortHandler = () => core.tryClose(cancelRid!);
    signal[add](abortHandler);
  }

  try {
    await op_pipe(srcBacking.rid, dstBacking.rid, cancelRid);
  } catch (e) {
    // On abort, propagate the signal's reason (matching the generic algorithm);
    // otherwise surface the underlying resource error. We can't tell from here
    // whether the read (source) or write (sink) side failed, so we tear down
    // both ends, subject to the prevent* flags.
    const error =
      signal !== undefined && signal.aborted
        ? signal.reason
        : annotateResourceStreamError(e);
    if (preventAbort === false) {
      try {
        await writableStreamDefaultWriterAbort(writer, error);
      } catch {
        /* keep the original error */
      }
    }
    if (preventCancel === false) {
      try {
        await readableStreamCancel(source, error);
      } catch {
        /* keep the original error */
      }
    }
    writableStreamDefaultWriterRelease(writer);
    readableStreamDefaultReaderRelease(reader);
    throw error;
  } finally {
    if (signal !== undefined) {
      signal[remove](abortHandler!);
      // `op_pipe` consumes the handle, but close defensively in case it errored
      // out before reaching that point. `tryClose` is a no-op if already gone.
      core.tryClose(cancelRid!);
    }
  }

  // The source reached EOF and every chunk has been flushed to the sink. Close
  // the sink (unless preventClose); if that rejects (e.g. the sink errors
  // during its flush/close) we must still release both ends and cancel the
  // source so its underlying resource is not leaked, matching the generic
  // algorithm's `finalize`, which always releases both ends. The close error is
  // rethrown after cleanup.
  let closeError;
  if (preventClose === false) {
    try {
      await writableStreamDefaultWriterClose(writer);
    } catch (e) {
      closeError = e;
    }
  }
  writableStreamDefaultWriterRelease(writer);
  // Close the source, releasing its underlying resource (honors autoClose).
  await readableStreamCancel(source, undefined);
  readableStreamDefaultReaderRelease(reader);
  if (closeError !== undefined) {
    throw closeError;
  }
}

/**
 * @template T
 * @param {ReadableStream<T>} source
 * @param {WritableStream<T>} dest
 * @param {boolean} preventClose
 * @param {boolean} preventAbort
 * @param {boolean} preventCancel
 * @param {AbortSignal=} signal
 * @returns {Promise<void>}
 */
function readableStreamPipeTo<T>(
  source: ReadableStream<T>,
  dest: WritableStream<T>,
  preventClose: boolean,
  preventAbort: boolean,
  preventCancel: boolean,
  signal?: AbortSignal,
): Promise<void> {
  assert(isReadableStream(source));
  assert(isWritableStream(dest));
  assert(
    typeof preventClose === "boolean" &&
      typeof preventAbort === "boolean" &&
      typeof preventCancel === "boolean",
  );
  assert(
    signal === undefined ||
      ObjectPrototypeIsPrototypeOf(AbortSignalPrototype, signal),
  );
  assert(!isReadableStreamLocked(source));
  assert(!isWritableStreamLocked(dest));

  // Fast path: when both ends are resource-backed, offload the whole streaming
  // operation to Rust. An `AbortSignal` is supported via a cancel handle, but
  // an already-aborted one is left to the slow path so its synchronous teardown
  // matches the spec exactly. Both streams must also be in their active state:
  // an already closed or errored stream carries spec-mandated behavior (a
  // specific stored error, or closing the destination when the source is
  // already closed) that only the slow path below implements.
  const srcBacking = getReadableStreamResourceBacking(source);
  const dstBacking = getWritableStreamResourceBacking(dest);
  if (
    srcBacking &&
    dstBacking &&
    (signal === undefined || !signal.aborted) &&
    source[_state] === "readable" &&
    dest[_state] === "writable"
  ) {
    return fastPipeTo(
      source,
      dest,
      srcBacking,
      dstBacking,
      preventClose,
      preventAbort,
      preventCancel,
      signal,
    );
  }

  // We use acquireReadableStreamDefaultReader even in case of ReadableByteStreamController
  // as the spec allows us, and the only reason to use BYOBReader is to do some smart things
  // with it, but the spec does not specify what things, so to simplify we stick to DefaultReader.
  const reader = acquireReadableStreamDefaultReader(source);
  const writer = acquireWritableStreamDefaultWriter(dest);
  source[_disturbed] = true;
  let shuttingDown = false;
  let currentWrite: Promise<void> = PromiseResolve(undefined);

  // Identity-transform writable bypass: when the destination is the
  // writable side of an identity TransformStream (what
  // `pipeThrough(new TransformStream())` produces), the writer acquired
  // above is pipe-internal and unobservable (the stream is locked), so the
  // per-chunk writable-side write ceremony (write request, queue node,
  // ready promise churn, sink dispatch and reaction) is dead weight.
  // Chunks are enqueued straight into the transform's readable controller
  // via transformStreamDefaultControllerEnqueue, which keeps the
  // transform's own backpressure and error bookkeeping. Because the
  // writable's queue is skipped, the writable-side pacing the generic loop
  // gets from the writer ready promise is reproduced with a slot count: a
  // writable accepts `highWaterMark` writes before applying backpressure,
  // and each write frees its slot when its transform completes. A
  // transform with backpressure (the initial state of every
  // TransformStream) completes its queued writes when the backpressure
  // next clears, and the sink write algorithm performs those transforms
  // without a backpressure re-check, so a bypass write occupies a slot
  // exactly when backpressure holds after its enqueue, and every occupied
  // slot is freed on the next clear. Without this the pump would stall on
  // the transform's initial backpressure before ever reading from the
  // source, deadlocking the pipe until the destination readable is
  // consumed (#36790). A custom writable size algorithm also disables the
  // route at setup: the slot count tracks chunks (size 1 each) and cannot
  // reproduce the strategy's size accounting, so only the default count-1
  // algorithm (compared by identity, like
  // writableStreamDefaultControllerGetChunkSize does) takes the bypass.
  // Any state change (close/abort/error on either side) permanently
  // disables the route and falls back to the generic writer path, which
  // surfaces the proper rejection, and shutdown first moves chunks the
  // bypass buffered ahead of the consumer back into writable-side writes so
  // they are delivered before the destination is aborted (see
  // moveBypassBufferToWritable).
  const bypassTS = dest[_identityBypassTS];
  let bypassActive =
    bypassTS !== undefined &&
    dest[_state] === "writable" &&
    bypassTS[_readable][_state] === "readable" &&
    dest[_controller][_strategySizeAlgorithm] === defaultSizeAlgorithm;
  const bypassWritableHWM = bypassActive ? dest[_controller][_strategyHWM] : 0;
  let bypassPendingWrites = 0;
  /** @type {Deferred<void>} */
  const promise: Deferred<void> = new Deferred();
  /** @type {() => void} */
  let abortAlgorithm: () => void;
  if (signal) {
    abortAlgorithm = () => {
      const error = signal.reason;
      /** @type {Array<() => Promise<void>>} */
      const actions: Array<() => Promise<void>> = [];
      if (preventAbort === false) {
        ArrayPrototypePush(actions, () => {
          if (dest[_state] === "writable") {
            return writableStreamAbort(dest, error);
          } else {
            return PromiseResolve(undefined);
          }
        });
      }
      if (preventCancel === false) {
        ArrayPrototypePush(actions, () => {
          if (source[_state] === "readable") {
            return readableStreamCancel(source, error);
          } else {
            return PromiseResolve(undefined);
          }
        });
      }
      shutdownWithAction(
        () =>
          SafePromiseAll(
            ArrayPrototypeMap(actions, (action) => action()),
          ) as Promise<void[]>,
        true,
        error,
      );
    };

    if (signal.aborted) {
      abortAlgorithm();
      return promise.promise;
    }
    signal[add](abortAlgorithm);
  }

  // Persistent pump. Instead of allocating a `new Promise`, a read-request
  // object with three closures, and an `uponPromise` chain per chunk, a single
  // hoisted read request is re-armed in a constant-depth loop: a synchronously
  // delivered chunk sets `syncAdvance` and the `do/while` re-arms without
  // growing the stack (like `readableStreamCollectIntoUint8Array`), while an
  // asynchronous delivery re-enters `pump` from `chunkSteps`. The writer-ready
  // microtask hop is skipped whenever the writable has no backpressure (checked
  // synchronously via `dest[_backpressure]`), so a fast sink drains at close to
  // the raw `reader.read()` loop's rate. The identity-transform bypass from
  // #35799 is preserved as a per-chunk branch the pump composes with.
  const noopHandler = () => {};
  let pumping = false;
  let syncAdvance = false;

  /** @param {any} chunk */
  function writeChunk(chunk: T) {
    if (bypassActive) {
      try {
        transformStreamDefaultControllerEnqueue(bypassTS[_controller], chunk);
        if (bypassTS[_backpressure] === true) {
          // Backpressure holds after the enqueue, so the next transform
          // would block behind the backpressure change promise: this write
          // keeps occupying a writable-side slot until the backpressure
          // clears (see the pacing comment above).
          bypassPendingWrites++;
        }
        return;
      } catch {
        // The transform errored or its readable side can no longer accept
        // chunks; the generic write below observes the same condition through
        // the writable's state and shuts the pipe down with the right error.
        bypassActive = false;
      }
    }
    // Track only the last write. A single shared rejection handler
    // (setPromiseIsHandledToTrue) keeps the write promise from surfacing as
    // unhandled without a per-chunk closure; the pipe surfaces write errors
    // through the writer's closed promise, and shutdown awaits the last write
    // via waitForWritesToFinish.
    currentWrite = writableStreamDefaultWriterWrite(writer, chunk);
    setPromiseIsHandledToTrue(currentWrite);
  }

  /** @type {ReadRequest} */
  const readRequest: ReadRequest<T> = {
    chunkSteps(chunk) {
      writeChunk(chunk);
      if (pumping) {
        syncAdvance = true;
      } else {
        pump();
      }
    },
    // Source close/error is finalized by the isOrBecomes{Closed,Errored}
    // handlers installed below; the pump simply stops re-arming.
    closeSteps: noopHandler,
    errorSteps: noopHandler,
  };

  function pump() {
    pumping = true;
    do {
      syncAdvance = false;
      if (shuttingDown === true) {
        break;
      }

      // Recompute identity-bypass eligibility each iteration; any state change
      // on either side permanently disables the route (a later chunk then
      // takes the generic writer path, surfacing the proper rejection).
      if (bypassActive) {
        const readableController = bypassTS[_readable][_controller];
        if (
          dest[_state] === "writable" &&
          writableStreamCloseQueuedOrInFlight(dest) === false &&
          readableStreamDefaultControllerCanCloseOrEnqueue(readableController)
        ) {
          if (bypassPendingWrites >= bypassWritableHWM) {
            // Every writable-side slot is occupied by a write whose
            // transform is blocked behind the transform's backpressure;
            // resume when the next readable-side pull clears it (which
            // frees the slots). Rejection (transform errored) is left to
            // the shutdown handlers.
            uponPromise(
              bypassTS[_backpressureChangePromise].promise,
              onBypassBackpressureCleared,
              noopHandler,
            );
            break;
          }
        } else {
          bypassActive = false;
        }
      }

      if (bypassActive === false && dest[_backpressure] === true) {
        // Writable backpressure: wait for the writer-ready promise, then
        // resume. Rejection (dest errored) is left to the shutdown handlers.
        uponPromise(writer[_readyPromise].promise, pump, noopHandler);
        break;
      }

      // No backpressure on the active path: read one chunk. A queued chunk is
      // delivered synchronously (chunkSteps sets syncAdvance and the loop
      // re-arms at constant stack depth); an empty queue delivers
      // asynchronously and re-enters pump from chunkSteps.
      readableStreamDefaultReaderRead(reader, readRequest);
    } while (syncAdvance);
    pumping = false;
  }

  function onBypassBackpressureCleared() {
    // The backpressure clear completes every transform queued behind it
    // (the sink write algorithm performs them without a backpressure
    // re-check), freeing all occupied writable-side slots at once.
    bypassPendingWrites = 0;
    pump();
  }

  isOrBecomesErrored(source, reader[_closedPromise].promise, (storedError) => {
    if (preventAbort === false) {
      shutdownWithAction(
        () => writableStreamAbort(dest, storedError),
        true,
        storedError,
      );
    } else {
      shutdown(true, storedError);
    }
  });

  isOrBecomesErrored(dest, writer[_closedPromise].promise, (storedError) => {
    if (preventCancel === false) {
      shutdownWithAction(
        () => readableStreamCancel(source, storedError),
        true,
        storedError,
      );
    } else {
      shutdown(true, storedError);
    }
  });

  isOrBecomesClosed(source, reader[_closedPromise].promise, () => {
    if (preventClose === false) {
      shutdownWithAction(() =>
        writableStreamDefaultWriterCloseWithErrorPropagation(writer),
      );
    } else {
      shutdown();
    }
  });

  if (
    writableStreamCloseQueuedOrInFlight(dest) === true ||
    dest[_state] === "closed"
  ) {
    const destClosed = new TypeError(
      "The destination writable stream closed before all the data could be piped to it.",
    );
    if (preventCancel === false) {
      shutdownWithAction(
        () => readableStreamCancel(source, destClosed),
        true,
        destClosed,
      );
    } else {
      shutdown(true, destClosed);
    }
  }

  pump();

  return promise.promise;

  /**
   * Bypass chunks the destination readable has not pulled yet sit in its
   * controller queue rather than in the writable's queue, where the generic
   * path would have parked them as pending writes. Shutdown must treat them
   * as pending writes as well: the spec waits for every written chunk to
   * finish before aborting or erroring the destination, whereas erroring the
   * readable would discard its queue. Move them back into writable-side
   * writes (in order; the queue is not observable, the identity transform
   * exposes no controller) so waitForWritesToFinish covers them, and let
   * the generic path handle whatever the pump reads afterwards.
   */
  function moveBypassBufferToWritable() {
    if (bypassActive === false) {
      return;
    }
    bypassActive = false;
    bypassPendingWrites = 0;
    const readableController = bypassTS[_readable][_controller];
    while (readableController[_queue].size > 0) {
      currentWrite = writableStreamDefaultWriterWrite(
        writer,
        dequeueValue(readableController),
      );
      setPromiseIsHandledToTrue(currentWrite);
    }
  }

  /** @returns {Promise<void>} */
  function waitForWritesToFinish(): Promise<void> {
    const oldCurrentWrite = currentWrite;
    // `currentWrite` is now the raw write promise (see writeChunk), which may
    // reject; settle either way, since write errors are surfaced through the
    // writer's closed promise rather than the individual write.
    const onSettled = () =>
      oldCurrentWrite !== currentWrite ? waitForWritesToFinish() : undefined;
    return transformPromiseWith(currentWrite, onSettled, onSettled);
  }

  /**
   * @param {ReadableStream | WritableStream} stream
   * @param {Promise<unknown>} promise
   * @param {(e: unknown) => void} action
   */
  function isOrBecomesErrored(
    stream: ReadableStream | WritableStream,
    promise: Promise<unknown>,
    action: (e: unknown) => void,
  ) {
    if (stream[_state] === "errored") {
      action(stream[_storedError]);
    } else {
      uponRejection(promise, action);
    }
  }

  /**
   * @param {ReadableStream} stream
   * @param {Promise<unknown>} promise
   * @param {() => void} action
   */
  function isOrBecomesClosed(
    stream: ReadableStream,
    promise: Promise<unknown>,
    action: () => void,
  ) {
    if (stream[_state] === "closed") {
      action();
    } else {
      uponFulfillment(promise, action);
    }
  }

  /**
   * @param {() => Promise<void[] | void>} action
   * @param {boolean=} originalIsError
   * @param {any=} originalError
   */
  function shutdownWithAction(
    action: () => Promise<void[] | void>,
    originalIsError?: boolean,
    originalError?: unknown,
  ) {
    function doTheRest() {
      uponPromise(
        action(),
        () => finalize(originalIsError, originalError),
        (newError) => finalize(true, newError),
      );
    }

    if (shuttingDown === true) {
      return;
    }
    shuttingDown = true;

    if (
      dest[_state] === "writable" &&
      writableStreamCloseQueuedOrInFlight(dest) === false
    ) {
      moveBypassBufferToWritable();
      uponFulfillment(waitForWritesToFinish(), doTheRest);
    } else {
      doTheRest();
    }
  }

  /**
   * @param {boolean=} isError
   * @param {any=} error
   */
  function shutdown(isError?: boolean, error?: unknown) {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    if (
      dest[_state] === "writable" &&
      writableStreamCloseQueuedOrInFlight(dest) === false
    ) {
      moveBypassBufferToWritable();
      uponFulfillment(waitForWritesToFinish(), () => finalize(isError, error));
    } else {
      finalize(isError, error);
    }
  }

  /**
   * @param {boolean=} isError
   * @param {any=} error
   */
  function finalize(isError?: boolean, error?: unknown) {
    writableStreamDefaultWriterRelease(writer);
    readableStreamDefaultReaderRelease(reader);

    if (signal !== undefined) {
      signal[remove](abortAlgorithm);
    }
    if (isError) {
      promise.reject(error);
    } else {
      promise.resolve(undefined);
    }
  }
}

/**
 * @param {ReadableStreamGenericReader | ReadableStreamBYOBReader} reader
 * @param {any} reason
 * @returns {Promise<void>}
 */
function readableStreamReaderGenericCancel(
  reader: ReadableStreamGenericReader | ReadableStreamBYOBReader,
  reason: unknown,
): Promise<void> {
  const stream = reader[_stream];
  assert(stream !== undefined);
  return readableStreamCancel(stream, reason);
}

/**
 * @template R
 * @param {ReadableStreamDefaultReader<R> | ReadableStreamBYOBReader} reader
 * @param {ReadableStream<R>} stream
 */
function readableStreamReaderGenericInitialize<R>(
  reader: ReadableStreamDefaultReader<R> | ReadableStreamBYOBReader,
  stream: ReadableStream<R>,
) {
  reader[_stream] = stream;
  stream[_reader] = reader;
  const state = stream[_state];
  if (state === "readable") {
    reader[_closedPromise] = new Deferred();
  } else if (state === "closed") {
    reader[_closedPromise] = new Deferred();
    reader[_closedPromise].resolve(undefined);
  } else {
    assert(state === "errored");
    reader[_closedPromise] = new Deferred();
    reader[_closedPromise].reject(stream[_storedError]);
    setPromiseIsHandledToTrue(reader[_closedPromise].promise);
  }
}

/**
 * @template R
 * @param {ReadableStreamGenericReader | ReadableStreamBYOBReader} reader
 */
function readableStreamReaderGenericRelease(
  reader: ReadableStreamGenericReader | ReadableStreamBYOBReader,
) {
  const stream = reader[_stream];
  assert(stream !== undefined);
  assert(stream[_reader] === reader);
  if (stream[_state] !== "readable") {
    reader[_closedPromise] = new Deferred();
  }
  // Mark the promise as handled before rejecting it. Otherwise the rejection is
  // momentarily observable as unhandled, which trips a debugger configured to
  // "pause on uncaught exceptions". See https://github.com/denoland/deno/issues/18513
  setPromiseIsHandledToTrue(reader[_closedPromise].promise);
  reader[_closedPromise].reject(
    new TypeError(
      "Reader was released and can no longer be used to monitor the stream's closedness.",
    ),
  );
  stream[_controller][_releaseSteps]();
  stream[_reader] = undefined as never;
  reader[_stream] = undefined;
}

/**
 * @param {ReadableStreamBYOBReader} reader
 * @param {any} e
 */
function readableStreamBYOBReaderErrorReadIntoRequests(
  reader: ReadableStreamBYOBReader,
  e: unknown,
) {
  const readIntoRequests = reader[_readIntoRequests];
  reader[_readIntoRequests] = new Queue();
  while (readIntoRequests.size !== 0) {
    readIntoRequests.dequeue()!.errorSteps(e);
  }
}

/**
 * @template R
 * @param {ReadableStream<R>} stream
 * @param {boolean} cloneForBranch2
 * @returns {[ReadableStream<R>, ReadableStream<R>]}
 */
function readableStreamTee<R>(
  stream: ReadableStream<R>,
  cloneForBranch2: boolean,
): [ReadableStream<R>, ReadableStream<R>] {
  assert(isReadableStream(stream));
  assert(typeof cloneForBranch2 === "boolean");
  if (
    ObjectPrototypeIsPrototypeOf(
      ReadableByteStreamControllerPrototype,
      stream[_controller],
    )
  ) {
    return readableByteStreamTee(stream);
  } else {
    return readableStreamDefaultTee(stream, cloneForBranch2);
  }
}

/**
 * @template R
 * @param {ReadableStream<R>} stream
 * @param {boolean} cloneForBranch2
 * @returns {[ReadableStream<R>, ReadableStream<R>]}
 */
function readableStreamDefaultTee<R>(
  stream: ReadableStream<R>,
  cloneForBranch2: boolean,
): [ReadableStream<R>, ReadableStream<R>] {
  assert(isReadableStream(stream));
  assert(typeof cloneForBranch2 === "boolean");
  const reader = acquireReadableStreamDefaultReader(stream);
  let reading = false;
  let readAgain: boolean = false;
  let canceled1 = false;
  let canceled2 = false;
  /** @type {any} */
  let reason1: unknown;
  /** @type {any} */
  let reason2: unknown;
  // eslint-disable-next-line prefer-const -- assigned once after the closures that capture it are declared, so it cannot be initialised at declaration
  let branch1: ReadableStream<R>;
  // eslint-disable-next-line prefer-const -- assigned once after the closures that capture it are declared, so it cannot be initialised at declaration
  let branch2: ReadableStream<R>;

  /** @type {Deferred<void>} */
  const cancelPromise: Deferred<void> = new Deferred();

  // The read request, its microtask callback, and the pending chunk slot are
  // allocated once per tee() rather than once per chunk: the `reading` flag
  // guarantees at most one read is in flight at a time.
  /** @type {R | undefined} */
  let pendingChunk: R | undefined;

  function chunkStepsMicrotask() {
    readAgain = false;
    const value1 = pendingChunk;
    let value2 = pendingChunk;
    pendingChunk = undefined;

    if (canceled2 === false && cloneForBranch2 === true) {
      try {
        value2 = structuredClone(value2);
      } catch (cloneError) {
        readableStreamDefaultControllerError(
          branch1[_controller] as ReadableStreamDefaultController<
            R | undefined
          >,
          cloneError,
        );
        readableStreamDefaultControllerError(
          branch2[_controller] as ReadableStreamDefaultController<
            R | undefined
          >,
          cloneError,
        );
        cancelPromise.resolve(readableStreamCancel(stream, cloneError));
        return;
      }
    }

    if (canceled1 === false) {
      readableStreamDefaultControllerEnqueue(
        branch1[_controller] as ReadableStreamDefaultController<R | undefined>,
        value1,
      );
    }
    if (canceled2 === false) {
      readableStreamDefaultControllerEnqueue(
        branch2[_controller] as ReadableStreamDefaultController<R | undefined>,
        value2,
      );
    }

    reading = false;
    if ((readAgain as boolean) === true) {
      pullAlgorithm();
    }
  }

  /** @type {ReadRequest<R>} */
  const readRequest: ReadRequest<R> = {
    chunkSteps(value) {
      pendingChunk = value;
      queueMicrotask(chunkStepsMicrotask);
    },
    closeSteps() {
      reading = false;
      if (canceled1 === false) {
        readableStreamDefaultControllerClose(
          branch1[_controller] as ReadableStreamDefaultController<
            R | undefined
          >,
        );
      }
      if (canceled2 === false) {
        readableStreamDefaultControllerClose(
          branch2[_controller] as ReadableStreamDefaultController<
            R | undefined
          >,
        );
      }
      if (canceled1 === false || canceled2 === false) {
        cancelPromise.resolve(undefined);
      }
    },
    errorSteps() {
      reading = false;
    },
  };

  // Returns undefined (synchronous completion sentinel understood by
  // readableStreamDefaultControllerCallPullIfNeeded) instead of a
  // resolved promise.
  function pullAlgorithm(): undefined {
    if (reading === true) {
      readAgain = true;
      return;
    }
    reading = true;
    readableStreamDefaultReaderRead(reader, readRequest);
  }

  /**
   * @param {any} reason
   * @returns {Promise<void>}
   */
  function cancel1Algorithm(reason: unknown): Promise<void> {
    canceled1 = true;
    reason1 = reason;
    if (canceled2 === true) {
      const compositeReason = [reason1, reason2];
      const cancelResult = readableStreamCancel(stream, compositeReason);
      cancelPromise.resolve(cancelResult);
    }
    return cancelPromise.promise;
  }

  /**
   * @param {any} reason
   * @returns {Promise<void>}
   */
  function cancel2Algorithm(reason: unknown): Promise<void> {
    canceled2 = true;
    reason2 = reason;
    if (canceled1 === true) {
      const compositeReason = [reason1, reason2];
      const cancelResult = readableStreamCancel(stream, compositeReason);
      cancelPromise.resolve(cancelResult);
    }
    return cancelPromise.promise;
  }

  function startAlgorithm() {}

  branch1 = createReadableStream(
    startAlgorithm,
    pullAlgorithm,
    cancel1Algorithm,
  );
  branch2 = createReadableStream(
    startAlgorithm,
    pullAlgorithm,
    cancel2Algorithm,
  );

  uponRejection(reader[_closedPromise].promise, (r) => {
    readableStreamDefaultControllerError(
      branch1[_controller] as ReadableStreamDefaultController<R | undefined>,
      r,
    );
    readableStreamDefaultControllerError(
      branch2[_controller] as ReadableStreamDefaultController<R | undefined>,
      r,
    );
    if (canceled1 === false || canceled2 === false) {
      cancelPromise.resolve(undefined);
    }
  });

  return [branch1, branch2];
}

/**
 * @template R
 * @param {ReadableStream<R>} stream
 * @returns {[ReadableStream<R>, ReadableStream<R>]}
 */
function readableByteStreamTee<R>(
  stream: ReadableStream<R>,
): [ReadableStream<R>, ReadableStream<R>] {
  assert(isReadableStream(stream));
  assert(
    ObjectPrototypeIsPrototypeOf(
      ReadableByteStreamControllerPrototype,
      stream[_controller] as ReadableByteStreamController,
    ),
  );
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the closures switch it between a default and a BYOB reader (pullWithDefaultReader / pullWithBYOBReader), which narrowing cannot follow
  let reader: any = acquireReadableStreamDefaultReader(stream);
  let reading = false;
  let readAgainForBranch1 = false;
  let readAgainForBranch2 = false;
  let canceled1 = false;
  let canceled2 = false;
  let reason1: unknown = undefined;
  let reason2: unknown = undefined;
  // eslint-disable-next-line prefer-const -- assigned once after the closures that capture it are declared, so it cannot be initialised at declaration
  let branch1: ByteStream;
  // eslint-disable-next-line prefer-const -- assigned once after the closures that capture it are declared, so it cannot be initialised at declaration
  let branch2: ByteStream;
  /** @type {Deferred<void>} */
  const cancelPromise: Deferred<void> = new Deferred();

  /**
   * @param {ReadableStreamBYOBReader} thisReader
   */
  function forwardReaderError(thisReader: ReadableStreamBYOBReader) {
    PromisePrototypeThen(
      thisReader[_closedPromise].promise,
      () => {
        // The source closed. If the in-flight source read was a BYOB read, its
        // read-into request was orphaned: readableStreamClose() only runs the
        // close steps of a default reader's read requests, not a BYOB reader's
        // read-into requests, so the readIntoRequest close steps that propagate
        // the close to the branches never ran and `reading` is still set. (When
        // the close instead arrives on a default source read, readRequest's
        // close steps already cleared `reading` and settled both branches, so
        // this is a no-op.) Commit the source's still-pending zero-filled
        // pull-into to run those close steps, which return the lent buffer to
        // the BYOB branch and settle both branches with `{ done: true }`.
        if (
          thisReader !== reader ||
          !reading ||
          !isReadableStreamBYOBReader(reader) ||
          (stream[_controller] as ReadableByteStreamController)[
            _pendingPullIntos
          ].size === 0
        ) {
          return;
        }
        const firstDescriptor = (
          stream[_controller] as ReadableByteStreamController
        )[_pendingPullIntos].peek()!;
        readableByteStreamControllerRespondInClosedState(
          stream[_controller] as ReadableByteStreamController,
          firstDescriptor,
        );
      },
      (e) => {
        if (thisReader !== reader) {
          return;
        }
        readableByteStreamControllerError(
          branch1[_controller] as ReadableByteStreamController,
          e,
        );
        readableByteStreamControllerError(
          branch2[_controller] as ReadableByteStreamController,
          e,
        );
        if (!canceled1 || !canceled2) {
          cancelPromise.resolve(undefined);
        }
      },
    );
  }

  // The read requests, their microtask callbacks, and the pending chunk and
  // branch slots are allocated once per tee() rather than once per chunk: the
  // `reading` flag guarantees at most one read is in flight at a time.
  /** @type {ArrayBufferView | undefined} */
  let pendingChunk: ArrayBufferView | undefined;

  function defaultReaderChunkStepsMicrotask() {
    const chunk = pendingChunk!;
    pendingChunk = undefined;
    readAgainForBranch1 = false;
    readAgainForBranch2 = false;
    const chunk1 = chunk;
    let chunk2 = chunk;
    if (!canceled1 && !canceled2) {
      try {
        chunk2 = cloneAsUint8Array(chunk);
      } catch (e) {
        readableByteStreamControllerError(
          branch1[_controller] as ReadableByteStreamController,
          e,
        );
        readableByteStreamControllerError(
          branch2[_controller] as ReadableByteStreamController,
          e,
        );
        cancelPromise.resolve(readableStreamCancel(stream, e));
        return;
      }
    }
    if (!canceled1) {
      readableByteStreamControllerEnqueue(
        branch1[_controller] as ReadableByteStreamController,
        chunk1,
      );
    }
    if (!canceled2) {
      readableByteStreamControllerEnqueue(
        branch2[_controller] as ReadableByteStreamController,
        chunk2,
      );
    }
    reading = false;
    if (readAgainForBranch1) {
      pull1Algorithm();
    } else if (readAgainForBranch2) {
      pull2Algorithm();
    }
  }

  /** @type {ReadRequest} */
  const readRequest: ReadRequest<ArrayBufferView> = {
    chunkSteps(chunk) {
      pendingChunk = chunk;
      queueMicrotask(defaultReaderChunkStepsMicrotask);
    },
    closeSteps() {
      reading = false;
      if (!canceled1) {
        readableByteStreamControllerClose(
          branch1[_controller] as ReadableByteStreamController,
        );
      }
      if (!canceled2) {
        readableByteStreamControllerClose(
          branch2[_controller] as ReadableByteStreamController,
        );
      }
      if (branch1[_controller][_pendingPullIntos].size !== 0) {
        readableByteStreamControllerRespond(
          branch1[_controller] as ReadableByteStreamController,
          0,
        );
      }
      if (branch2[_controller][_pendingPullIntos].size !== 0) {
        readableByteStreamControllerRespond(
          branch2[_controller] as ReadableByteStreamController,
          0,
        );
      }
      if (!canceled1 || !canceled2) {
        cancelPromise.resolve(undefined);
      }
    },
    errorSteps() {
      reading = false;
    },
  };

  function pullWithDefaultReader() {
    if (isReadableStreamBYOBReader(reader)) {
      assert(reader[_readIntoRequests].size === 0);
      readableStreamBYOBReaderRelease(reader);
      reader = acquireReadableStreamDefaultReader(stream);
      forwardReaderError(reader);
    }
    readableStreamDefaultReaderRead(reader, readRequest);
  }

  // Which branch the in-flight BYOB read is for; set before each BYOB read
  // and consumed by the shared readIntoRequest below.
  let byobForBranch2 = false;

  function byobReaderChunkStepsMicrotask() {
    const chunk = pendingChunk!;
    pendingChunk = undefined;
    const forBranch2 = byobForBranch2;
    const byobBranch = forBranch2 ? branch2 : branch1;
    const otherBranch = forBranch2 ? branch1 : branch2;
    readAgainForBranch1 = false;
    readAgainForBranch2 = false;
    const byobCanceled = forBranch2 ? canceled2 : canceled1;
    const otherCanceled = forBranch2 ? canceled1 : canceled2;
    if (!otherCanceled) {
      let clonedChunk;
      try {
        clonedChunk = cloneAsUint8Array(chunk);
      } catch (e) {
        readableByteStreamControllerError(
          byobBranch[_controller] as ReadableByteStreamController,
          e,
        );
        readableByteStreamControllerError(
          otherBranch[_controller] as ReadableByteStreamController,
          e,
        );
        cancelPromise.resolve(readableStreamCancel(stream, e));
        return;
      }
      if (!byobCanceled) {
        readableByteStreamControllerRespondWithNewView(
          byobBranch[_controller] as ReadableByteStreamController,
          chunk,
        );
      }
      readableByteStreamControllerEnqueue(
        otherBranch[_controller] as ReadableByteStreamController,
        clonedChunk,
      );
    } else if (!byobCanceled) {
      readableByteStreamControllerRespondWithNewView(
        byobBranch[_controller] as ReadableByteStreamController,
        chunk,
      );
    }
    reading = false;
    if (readAgainForBranch1) {
      pull1Algorithm();
    } else if (readAgainForBranch2) {
      pull2Algorithm();
    }
  }

  /** @type {ReadIntoRequest} */
  const readIntoRequest: ReadIntoRequest = {
    chunkSteps(chunk) {
      pendingChunk = chunk;
      queueMicrotask(byobReaderChunkStepsMicrotask);
    },
    closeSteps(chunk) {
      reading = false;
      const forBranch2 = byobForBranch2;
      const byobBranch = forBranch2 ? branch2 : branch1;
      const otherBranch = forBranch2 ? branch1 : branch2;
      const byobCanceled = forBranch2 ? canceled2 : canceled1;
      const otherCanceled = forBranch2 ? canceled1 : canceled2;
      if (!byobCanceled) {
        readableByteStreamControllerClose(
          byobBranch[_controller] as ReadableByteStreamController,
        );
      }
      if (!otherCanceled) {
        readableByteStreamControllerClose(
          otherBranch[_controller] as ReadableByteStreamController,
        );
      }
      if (chunk !== undefined) {
        let byteLength;
        if (isTypedArray(chunk)) {
          byteLength = TypedArrayPrototypeGetByteLength(chunk as Uint8Array);
        } else {
          byteLength = DataViewPrototypeGetByteLength(chunk as DataView);
        }
        assert(byteLength === 0);
        if (!byobCanceled) {
          readableByteStreamControllerRespondWithNewView(
            byobBranch[_controller] as ReadableByteStreamController,
            chunk,
          );
        }
        if (
          !otherCanceled &&
          otherBranch[_controller][_pendingPullIntos].size !== 0
        ) {
          readableByteStreamControllerRespond(
            otherBranch[_controller] as ReadableByteStreamController,
            0,
          );
        }
      }
      if (!byobCanceled || !otherCanceled) {
        cancelPromise.resolve(undefined);
      }
    },
    errorSteps() {
      reading = false;
    },
  };

  function pullWithBYOBReader(view: ArrayBufferView, forBranch2: boolean) {
    if (isReadableStreamDefaultReader(reader)) {
      assert(reader[_readRequests].size === 0);
      readableStreamDefaultReaderRelease(reader);
      reader = acquireReadableStreamBYOBReader(stream);
      forwardReaderError(reader);
    }
    byobForBranch2 = forBranch2;
    readableStreamBYOBReaderRead(reader, view, 1, readIntoRequest);
  }

  // pull1Algorithm/pull2Algorithm return undefined (synchronous completion
  // sentinel understood by readableByteStreamControllerCallPullIfNeeded)
  // instead of a resolved promise.
  function pull1Algorithm(): undefined {
    if (reading) {
      readAgainForBranch1 = true;
      return;
    }
    reading = true;
    const byobRequest = readableByteStreamControllerGetBYOBRequest(
      branch1[_controller] as ReadableByteStreamController,
    );
    if (byobRequest === null) {
      pullWithDefaultReader();
    } else {
      pullWithBYOBReader(byobRequest[_view]!, false);
    }
  }

  function pull2Algorithm(): undefined {
    if (reading) {
      readAgainForBranch2 = true;
      return;
    }
    reading = true;
    const byobRequest = readableByteStreamControllerGetBYOBRequest(
      branch2[_controller] as ReadableByteStreamController,
    );
    if (byobRequest === null) {
      pullWithDefaultReader();
    } else {
      pullWithBYOBReader(byobRequest[_view]!, true);
    }
  }

  function cancel1Algorithm(reason: unknown) {
    canceled1 = true;
    reason1 = reason;
    if (canceled2) {
      const compositeReason = [reason1, reason2];
      const cancelResult = readableStreamCancel(stream, compositeReason);
      cancelPromise.resolve(cancelResult);
    }
    return cancelPromise.promise;
  }

  function cancel2Algorithm(reason: unknown) {
    canceled2 = true;
    reason2 = reason;
    if (canceled1) {
      const compositeReason = [reason1, reason2];
      const cancelResult = readableStreamCancel(stream, compositeReason);
      cancelPromise.resolve(cancelResult);
    }
    return cancelPromise.promise;
  }

  function startAlgorithm() {
    return undefined;
  }

  branch1 = createReadableByteStream(
    startAlgorithm,
    pull1Algorithm,
    cancel1Algorithm,
  );
  branch2 = createReadableByteStream(
    startAlgorithm,
    pull2Algorithm,
    cancel2Algorithm,
  );

  branch1[_original] = stream;
  branch2[_original] = stream;

  forwardReaderError(reader);
  return [branch1, branch2];
}

/**
 * @param {ReadableStream<ArrayBuffer>} stream
 * @param {ReadableByteStreamController} controller
 * @param {() => void} startAlgorithm
 * @param {() => Promise<void> | undefined} pullAlgorithm
 * @param {(reason: unknown) => Promise<void>} cancelAlgorithm
 * @param {number} highWaterMark
 * @param {number | undefined} autoAllocateChunkSize
 */
function setUpReadableByteStreamController(
  stream: ReadableStream,
  controller: ReadableByteStreamController,
  startAlgorithm: (controller: ReadableByteStreamController) => unknown,
  pullAlgorithm: (
    controller: ReadableByteStreamController,
  ) => Promise<void> | undefined,
  cancelAlgorithm: (
    reason: unknown,
    controller: ReadableByteStreamController,
  ) => Promise<void>,
  highWaterMark: number,
  autoAllocateChunkSize: number | undefined,
) {
  assert(stream[_controller] === undefined);
  if (autoAllocateChunkSize !== undefined) {
    assert(NumberIsInteger(autoAllocateChunkSize));
    assert(autoAllocateChunkSize >= 0);
  }
  controller[_stream] = stream;
  controller[_pullAgain] = controller[_pulling] = false;
  controller[_byobRequest] = null;
  resetQueue(controller);
  controller[_closeRequested] = controller[_started] = false;
  controller[_strategyHWM] = highWaterMark;
  controller[_pullAlgorithm] = pullAlgorithm;
  controller[_cancelAlgorithm] = cancelAlgorithm;
  controller[_autoAllocateChunkSize] = autoAllocateChunkSize;
  controller[_pendingPullIntos] = new Queue();
  stream[_controller] = controller;
  stream[_controllerErrorFunction] = (error: unknown) =>
    readableByteStreamControllerError(controller, error);
  const startResult = startAlgorithm(controller);
  const startPromise = PromiseResolve(startResult);
  uponPromise(
    startPromise,
    () => {
      controller[_started] = true;
      assert(controller[_pulling] === false);
      assert(controller[_pullAgain] === false);
      readableByteStreamControllerCallPullIfNeeded(controller);
    },
    (r) => {
      readableByteStreamControllerError(controller, r);
    },
  );
}

/**
 * @param {ReadableStream<ArrayBuffer>} stream
 * @param {UnderlyingSource} underlyingSource
 * @param {UnderlyingSource} underlyingSourceDict
 * @param {number} highWaterMark
 */
// Shared underlying-source algorithms. The controller carries the user's
// underlying source and its converted dict in slots (see
// _underlyingSourceDict); these module-level functions replace the
// per-stream wrapper closures the FromUnderlyingSource setup functions
// used to allocate. Start and pull receive the controller from their call
// sites; cancel receives it as a second argument (internal cancel
// algorithms ignore it).
function underlyingSourceStartDefault(
  controller: ReadableStreamDefaultController,
) {
  return webidl.invokeCallbackFunction(
    controller[_underlyingSourceDict]!.start!,
    [controller],
    controller[_underlyingSource],
    webidl.converters.any,
    "Failed to execute 'startAlgorithm' on 'ReadableStreamDefaultController'",
  );
}

function underlyingSourcePullDefault(
  controller: ReadableStreamDefaultController,
) {
  return webidl.invokeCallbackFunction(
    controller[_underlyingSourceDict]!.pull!,
    [controller],
    controller[_underlyingSource],
    webidl.converters["Promise<undefined>"],
    "Failed to execute 'pullAlgorithm' on 'ReadableStreamDefaultController'",
    true,
  );
}

function underlyingSourceCancelDefault(
  reason: unknown,
  controller: ReadableStreamDefaultController,
) {
  return webidl.invokeCallbackFunction(
    controller[_underlyingSourceDict]!.cancel!,
    [reason],
    controller[_underlyingSource],
    webidl.converters["Promise<undefined>"],
    "Failed to execute 'cancelAlgorithm' on 'ReadableStreamDefaultController'",
    true,
  );
}

function underlyingSourceStartByte(controller: ReadableByteStreamController) {
  return webidl.invokeCallbackFunction(
    controller[_underlyingSourceDict]!.start!,
    [controller],
    controller[_underlyingSource],
    webidl.converters.any,
    "Failed to execute 'startAlgorithm' on 'ReadableByteStreamController'",
  );
}

function underlyingSourcePullByte(controller: ReadableByteStreamController) {
  return webidl.invokeCallbackFunction(
    controller[_underlyingSourceDict]!.pull!,
    [controller],
    controller[_underlyingSource],
    webidl.converters["Promise<undefined>"],
    "Failed to execute 'pullAlgorithm' on 'ReadableByteStreamController'",
    true,
  );
}

function underlyingSourceCancelByte(
  reason: unknown,
  controller: ReadableByteStreamController,
) {
  return webidl.invokeCallbackFunction(
    controller[_underlyingSourceDict]!.cancel!,
    [reason],
    controller[_underlyingSource],
    webidl.converters["Promise<undefined>"],
    "Failed to execute 'cancelAlgorithm' on 'ReadableByteStreamController'",
    true,
  );
}

function setUpReadableByteStreamControllerFromUnderlyingSource(
  stream: ReadableStream,
  underlyingSource: UnderlyingSource,
  underlyingSourceDict: UnderlyingSource,
  highWaterMark: number,
) {
  const controller = new ReadableByteStreamController(_brand);
  /** @type {() => void} */
  let startAlgorithm: Parameters<typeof setUpReadableByteStreamController>[2] =
    _defaultStartAlgorithm;
  /** @type {() => Promise<void>} */
  let pullAlgorithm: Parameters<typeof setUpReadableByteStreamController>[3] =
    _defaultPullAlgorithm;
  /** @type {(reason: unknown) => Promise<void>} */
  let cancelAlgorithm: Parameters<typeof setUpReadableByteStreamController>[4] =
    _defaultCancelAlgorithm;
  controller[_underlyingSource] = underlyingSource;
  controller[_underlyingSourceDict] = underlyingSourceDict;
  if (underlyingSourceDict.start !== undefined) {
    startAlgorithm = underlyingSourceStartByte;
  }
  if (underlyingSourceDict.pull !== undefined) {
    pullAlgorithm = underlyingSourcePullByte;
  }
  if (underlyingSourceDict.cancel !== undefined) {
    cancelAlgorithm = underlyingSourceCancelByte;
  }
  const autoAllocateChunkSize = underlyingSourceDict["autoAllocateChunkSize"];
  if (autoAllocateChunkSize === 0) {
    throw new TypeError('"autoAllocateChunkSize" must be greater than 0');
  }
  setUpReadableByteStreamController(
    stream,
    controller,
    startAlgorithm,
    pullAlgorithm,
    cancelAlgorithm,
    highWaterMark,
    autoAllocateChunkSize,
  );
}

/**
 * @template R
 * @param {ReadableStream<R>} stream
 * @param {ReadableStreamDefaultController<R>} controller
 * @param {(controller: ReadableStreamDefaultController<R>) => void | Promise<void>} startAlgorithm
 * @param {(controller: ReadableStreamDefaultController<R>) => Promise<void> | undefined} pullAlgorithm
 * @param {(reason: unknown) => Promise<void>} cancelAlgorithm
 * @param {number} highWaterMark
 * @param {(chunk: R) => number} sizeAlgorithm
 */
function setUpReadableStreamDefaultController<R>(
  stream: ReadableStream<R>,
  controller: ReadableStreamDefaultController<R>,
  startAlgorithm: (controller: ReadableStreamDefaultController<R>) => unknown,
  pullAlgorithm: (
    controller: ReadableStreamDefaultController<R>,
  ) => Promise<void> | undefined,
  cancelAlgorithm: (
    reason: unknown,
    controller: ReadableStreamDefaultController<R>,
  ) => Promise<void>,
  highWaterMark: number,
  sizeAlgorithm: (chunk: R) => number,
) {
  assert(stream[_controller] === undefined);
  controller[_stream] = stream;
  resetQueue(controller);
  controller[_started] =
    controller[_closeRequested] =
    controller[_pullAgain] =
    controller[_pulling] =
      false;
  controller[_strategySizeAlgorithm] = sizeAlgorithm;
  controller[_strategyHWM] = highWaterMark;
  controller[_pullAlgorithm] = pullAlgorithm;
  controller[_cancelAlgorithm] = cancelAlgorithm;
  stream[_controller] = controller;
  stream[_controllerErrorFunction] = (error: unknown) =>
    readableStreamDefaultControllerError(controller, error);
  const startResult = startAlgorithm(controller);
  const startPromise = PromiseResolve(startResult);
  uponPromise(
    startPromise,
    () => {
      controller[_started] = true;
      assert(controller[_pulling] === false);
      assert(controller[_pullAgain] === false);
      readableStreamDefaultControllerCallPullIfNeeded(controller);
    },
    (r) => {
      readableStreamDefaultControllerError(controller, r);
    },
  );
}

/**
 * @template R
 * @param {ReadableStream<R>} stream
 * @param {UnderlyingSource} underlyingSource
 * @param {UnderlyingSource} underlyingSourceDict
 * @param {number} highWaterMark
 * @param {(chunk: R) => number} sizeAlgorithm
 */
function setUpReadableStreamDefaultControllerFromUnderlyingSource<R>(
  stream: ReadableStream<R>,
  underlyingSource: UnderlyingSource,
  underlyingSourceDict: UnderlyingSource,
  highWaterMark: number,
  sizeAlgorithm: (chunk: R) => number,
) {
  const controller = new ReadableStreamDefaultController(_brand);
  /** @type {() => Promise<void>} */
  let startAlgorithm: Parameters<
    typeof setUpReadableStreamDefaultController<R>
  >[2] = _defaultStartAlgorithm;
  /** @type {() => Promise<void>} */
  let pullAlgorithm: Parameters<
    typeof setUpReadableStreamDefaultController<R>
  >[3] = _defaultPullAlgorithm;
  /** @type {(reason?: unknown) => Promise<void>} */
  let cancelAlgorithm: Parameters<
    typeof setUpReadableStreamDefaultController<R>
  >[4] = _defaultCancelAlgorithm;
  controller[_underlyingSource] = underlyingSource;
  controller[_underlyingSourceDict] = underlyingSourceDict;
  if (underlyingSourceDict.start !== undefined) {
    startAlgorithm = underlyingSourceStartDefault;
  }
  if (underlyingSourceDict.pull !== undefined) {
    pullAlgorithm = underlyingSourcePullDefault;
  }
  if (underlyingSourceDict.cancel !== undefined) {
    cancelAlgorithm = underlyingSourceCancelDefault;
  }
  setUpReadableStreamDefaultController(
    stream,
    controller,
    startAlgorithm,
    pullAlgorithm,
    cancelAlgorithm,
    highWaterMark,
    sizeAlgorithm,
  );
}

/**
 * @template R
 * @param {ReadableStreamBYOBReader} reader
 * @param {ReadableStream<R>} stream
 */
function setUpReadableStreamBYOBReader(
  reader: ReadableStreamBYOBReader,
  stream: ReadableStream,
) {
  if (isReadableStreamLocked(stream)) {
    throw new TypeError("ReadableStream is locked");
  }
  if (
    !ObjectPrototypeIsPrototypeOf(
      ReadableByteStreamControllerPrototype,
      stream[_controller],
    )
  ) {
    throw new TypeError("Cannot use a BYOB reader with a non-byte stream");
  }
  readableStreamReaderGenericInitialize(reader, stream);
  reader[_readIntoRequests] = new Queue();
}

/**
 * @template R
 * @param {ReadableStreamDefaultReader<R>} reader
 * @param {ReadableStream<R>} stream
 */
function setUpReadableStreamDefaultReader<R>(
  reader: ReadableStreamDefaultReader<R>,
  stream: ReadableStream<R>,
) {
  if (isReadableStreamLocked(stream)) {
    throw new TypeError("ReadableStream is locked");
  }
  readableStreamReaderGenericInitialize(reader, stream);
  reader[_readRequests] = new Queue();
}

/**
 * @template O
 * @param {TransformStream<unknown, O>} stream
 * @param {TransformStreamDefaultController<O>} controller
 * @param {(chunk: O, controller: TransformStreamDefaultController<O>) => Promise<void>} transformAlgorithm
 * @param {(controller: TransformStreamDefaultController<O>) => Promise<void>} flushAlgorithm
 * @param {(reason: unknown) => Promise<void>} cancelAlgorithm
 */
function setUpTransformStreamDefaultController<I, O>(
  stream: TransformStream<I, O>,
  controller: TransformStreamDefaultController<O>,
  transformAlgorithm: (
    chunk: O,
    controller: TransformStreamDefaultController<O>,
  ) => Promise<void> | undefined,
  flushAlgorithm: (
    controller: TransformStreamDefaultController<O>,
  ) => Promise<void>,
  cancelAlgorithm: (reason: unknown) => Promise<void>,
  isIdentityTransform = false,
) {
  assert(ObjectPrototypeIsPrototypeOf(TransformStreamPrototype, stream));
  assert(stream[_controller] === undefined);
  controller[_stream] = stream;
  stream[_controller] = controller;
  // `node:stream`'s `addAbortSignal` treats a `TransformStream` as a web stream
  // (see `isWebStream`) and aborts it via this function; erroring the transform
  // errors both its readable and writable sides.
  stream[_controllerErrorFunction] = (error: unknown) =>
    transformStreamError(stream, error);
  controller[_transformAlgorithm] = transformAlgorithm;
  controller[_flushAlgorithm] = flushAlgorithm;
  controller[_cancelAlgorithm] = cancelAlgorithm;
  controller[_isIdentityTransform] = isIdentityTransform;
}

/**
 * @template I
 * @template O
 * @param {TransformStream<I, O>} stream
 * @param {Transformer<I, O>} transformer
 * @param {Transformer<I, O>} transformerDict
 */
function setUpTransformStreamDefaultControllerFromTransformer<I, O>(
  stream: TransformStream<I, O>,
  transformer: Transformer<I, O>,
  transformerDict: Transformer<I, O>,
) {
  /** @type {TransformStreamDefaultController<O>} */
  const controller: TransformStreamDefaultController<O> =
    new TransformStreamDefaultController(_brand);
  /** @type {(chunk: O, controller: TransformStreamDefaultController<O>) => Promise<void>} */
  let transformAlgorithm: (
    chunk: O,
    controller: TransformStreamDefaultController<O>,
  ) => Promise<void> | undefined = (chunk: O) => {
    try {
      transformStreamDefaultControllerEnqueue(controller, chunk);
    } catch (e) {
      return PromiseReject(e);
    }
    return PromiseResolve(undefined);
  };
  /** @type {(controller: TransformStreamDefaultController<O>) => Promise<void>} */
  let flushAlgorithm: (
    controller: TransformStreamDefaultController<O>,
  ) => Promise<void> = _defaultFlushAlgorithm;
  let cancelAlgorithm: (reason: unknown) => Promise<void> =
    _defaultCancelAlgorithm;
  if (transformerDict.transform !== undefined) {
    const transformCallback = transformerDict.transform;
    // Synchronous-transform fast path: a transform() that enqueues and returns
    // undefined (or any non-thenable) completes without a wrapper promise from
    // the Promise<undefined> converter. Returning undefined signals synchronous
    // completion to transformStreamDefaultControllerPerformTransform, which then
    // skips that promise and the transformPromiseWith() microtask hop -- pure
    // per-chunk overhead on the transform hot loop. A synchronous throw becomes
    // a rejected promise so the stream errors as before; a thenable return keeps
    // the full async path (matching webidl.invokeCallbackFunction).
    transformAlgorithm = (
      chunk: O,
      controller: TransformStreamDefaultController<O>,
    ) => {
      let rv;
      try {
        rv = ReflectApply(transformCallback, transformer, [chunk, controller]);
      } catch (err) {
        return PromiseReject(err);
      }
      if (rv === undefined || typeof rv?.then !== "function") {
        return undefined;
      }
      return PromiseResolve(rv);
    };
  }
  if (transformerDict.flush !== undefined) {
    flushAlgorithm = (controller: TransformStreamDefaultController<O>) =>
      webidl.invokeCallbackFunction(
        transformerDict.flush!,
        [controller],
        transformer,
        webidl.converters["Promise<undefined>"],
        "Failed to execute 'flushAlgorithm' on 'TransformStreamDefaultController'",
        true,
      );
  }
  if (transformerDict.cancel !== undefined) {
    cancelAlgorithm = (reason: unknown) =>
      webidl.invokeCallbackFunction(
        transformerDict.cancel!,
        [reason],
        transformer,
        webidl.converters["Promise<undefined>"],
        "Failed to execute 'cancelAlgorithm' on 'TransformStreamDefaultController'",
        true,
      );
  }
  setUpTransformStreamDefaultController(
    stream,
    controller,
    transformAlgorithm,
    flushAlgorithm,
    cancelAlgorithm,
    transformerDict.transform === undefined,
  );
  if (transformerDict.transform === undefined) {
    stream[_writable][_identityBypassTS] = stream;
  }
}

/**
 * @template W
 * @param {WritableStream<W>} stream
 * @param {WritableStreamDefaultController<W>} controller
 * @param {(controller: WritableStreamDefaultController<W>) => Promise<void>} startAlgorithm
 * @param {(chunk: W, controller: WritableStreamDefaultController<W>) => Promise<void>} writeAlgorithm
 * @param {() => Promise<void>} closeAlgorithm
 * @param {(reason?: unknown) => Promise<void>} abortAlgorithm
 * @param {number} highWaterMark
 * @param {(chunk: W) => number} sizeAlgorithm
 */
function setUpWritableStreamDefaultController<W>(
  stream: WritableStream<W>,
  controller: WritableStreamDefaultController<W>,
  startAlgorithm: (controller: WritableStreamDefaultController<W>) => unknown,
  writeAlgorithm: (
    chunk: W,
    controller: WritableStreamDefaultController<W>,
  ) => Promise<void>,
  closeAlgorithm: () => Promise<void>,
  abortAlgorithm: (reason?: unknown) => Promise<void>,
  highWaterMark: number,
  sizeAlgorithm: (chunk: W) => number,
) {
  assert(isWritableStream(stream));
  assert(stream[_controller] === undefined);
  controller[_stream] = stream;
  stream[_controller] = controller;
  stream[_controllerErrorFunction] = (error: unknown) =>
    writableStreamDefaultControllerErrorIfNeeded(controller, error);
  resetQueue(controller);
  controller[_signal] = newSignal();
  controller[_started] = false;
  controller[_strategySizeAlgorithm] = sizeAlgorithm;
  controller[_strategyHWM] = highWaterMark;
  controller[_writeAlgorithm] = writeAlgorithm;
  controller[_closeAlgorithm] = closeAlgorithm;
  controller[_abortAlgorithm] = abortAlgorithm;
  const backpressure =
    writableStreamDefaultControllerGetBackpressure(controller);
  writableStreamUpdateBackpressure(stream, backpressure);
  const startResult = startAlgorithm(controller);
  const startPromise = resolvePromiseWith(startResult);
  uponPromise(
    startPromise,
    () => {
      assert(stream[_state] === "writable" || stream[_state] === "erroring");
      controller[_started] = true;
      writableStreamDefaultControllerAdvanceQueueIfNeeded(controller);
    },
    (r) => {
      assert(stream[_state] === "writable" || stream[_state] === "erroring");
      controller[_started] = true;
      writableStreamDealWithRejection(stream, r);
    },
  );
}

/**
 * @template W
 * @param {WritableStream<W>} stream
 * @param {UnderlyingSink<W>} underlyingSink
 * @param {UnderlyingSink<W>} underlyingSinkDict
 * @param {number} highWaterMark
 * @param {(chunk: W) => number} sizeAlgorithm
 */
function setUpWritableStreamDefaultControllerFromUnderlyingSink<W>(
  stream: WritableStream<W>,
  underlyingSink: UnderlyingSink<W>,
  underlyingSinkDict: UnderlyingSink<W>,
  highWaterMark: number,
  sizeAlgorithm: (chunk: W) => number,
) {
  const controller = new WritableStreamDefaultController(_brand);
  /** @type {(controller: WritableStreamDefaultController<W>) => any} */
  let startAlgorithm: Parameters<
    typeof setUpWritableStreamDefaultController<W>
  >[2] = _defaultStartAlgorithm;
  /** @type {(chunk: W, controller: WritableStreamDefaultController<W>) => Promise<void>} */
  let writeAlgorithm: Parameters<
    typeof setUpWritableStreamDefaultController<W>
  >[3] = _defaultWriteAlgorithm;
  let closeAlgorithm: Parameters<
    typeof setUpWritableStreamDefaultController<W>
  >[4] = _defaultCloseAlgorithm;
  /** @type {(reason?: unknown) => Promise<void>} */
  let abortAlgorithm: Parameters<
    typeof setUpWritableStreamDefaultController<W>
  >[5] = _defaultAbortAlgorithm;

  if (underlyingSinkDict.start !== undefined) {
    startAlgorithm = () =>
      webidl.invokeCallbackFunction(
        underlyingSinkDict.start!,
        [controller],
        underlyingSink,
        webidl.converters.any,
        "Failed to execute 'startAlgorithm' on 'WritableStreamDefaultController'",
      );
  }
  if (underlyingSinkDict.write !== undefined) {
    writeAlgorithm = (chunk: unknown) =>
      webidl.invokeCallbackFunction(
        underlyingSinkDict.write!,
        [chunk, controller],
        underlyingSink,
        webidl.converters["Promise<undefined>"],
        "Failed to execute 'writeAlgorithm' on 'WritableStreamDefaultController'",
        true,
      );
  }
  if (underlyingSinkDict.close !== undefined) {
    closeAlgorithm = () =>
      webidl.invokeCallbackFunction(
        underlyingSinkDict.close!,
        [],
        underlyingSink,
        webidl.converters["Promise<undefined>"],
        "Failed to execute 'closeAlgorithm' on 'WritableStreamDefaultController'",
        true,
      );
  }
  if (underlyingSinkDict.abort !== undefined) {
    abortAlgorithm = (reason: unknown) =>
      webidl.invokeCallbackFunction(
        underlyingSinkDict.abort!,
        [reason],
        underlyingSink,
        webidl.converters["Promise<undefined>"],
        "Failed to execute 'abortAlgorithm' on 'WritableStreamDefaultController'",
        true,
      );
  }
  setUpWritableStreamDefaultController(
    stream,
    controller,
    startAlgorithm,
    writeAlgorithm,
    closeAlgorithm,
    abortAlgorithm,
    highWaterMark,
    sizeAlgorithm,
  );
}

/**
 * @template W
 * @param {WritableStreamDefaultWriter<W>} writer
 * @param {WritableStream<W>} stream
 */
function setUpWritableStreamDefaultWriter<W>(
  writer: WritableStreamDefaultWriter<W>,
  stream: WritableStream<W>,
) {
  if (isWritableStreamLocked(stream) === true) {
    throw new TypeError("The stream is already locked");
  }
  writer[_stream] = stream;
  stream[_writer] = writer;
  const state = stream[_state];
  if (state === "writable") {
    if (
      writableStreamCloseQueuedOrInFlight(stream) === false &&
      stream[_backpressure] === true
    ) {
      writer[_readyPromise] = new Deferred();
    } else {
      writer[_readyPromise] = new Deferred();
      writer[_readyPromise].resolve(undefined);
    }
    writer[_closedPromise] = new Deferred();
  } else if (state === "erroring") {
    writer[_readyPromise] = new Deferred();
    writer[_readyPromise].reject(stream[_storedError]);
    setPromiseIsHandledToTrue(writer[_readyPromise].promise);
    writer[_closedPromise] = new Deferred();
  } else if (state === "closed") {
    writer[_readyPromise] = new Deferred();
    writer[_readyPromise].resolve(undefined);
    writer[_closedPromise] = new Deferred();
    writer[_closedPromise].resolve(undefined);
  } else {
    assert(state === "errored");
    const storedError = stream[_storedError];
    writer[_readyPromise] = new Deferred();
    writer[_readyPromise].reject(storedError);
    setPromiseIsHandledToTrue(writer[_readyPromise].promise);
    writer[_closedPromise] = new Deferred();
    writer[_closedPromise].reject(storedError);
    setPromiseIsHandledToTrue(writer[_closedPromise].promise);
  }
}

/** @param {TransformStreamDefaultController} controller */
function transformStreamDefaultControllerClearAlgorithms(
  controller: TransformStreamDefaultController,
) {
  controller[_transformAlgorithm] = undefined as never;
  controller[_flushAlgorithm] = undefined as never;
  controller[_cancelAlgorithm] = undefined as never;
}

/**
 * @template O
 * @param {TransformStreamDefaultController<O>} controller
 * @param {O} chunk
 */
function transformStreamDefaultControllerEnqueue<O>(
  controller: TransformStreamDefaultController<O>,
  chunk: O,
) {
  const stream = controller[_stream];
  const readableController = stream[_readable][_controller];
  if (
    readableStreamDefaultControllerCanCloseOrEnqueue(
      readableController as ReadableStreamDefaultController<O>,
    ) === false
  ) {
    throw new TypeError("Readable stream is unavailable");
  }
  try {
    readableStreamDefaultControllerEnqueue(
      readableController as ReadableStreamDefaultController<O>,
      chunk,
    );
  } catch (e) {
    transformStreamErrorWritableAndUnblockWrite(stream, e);
    throw stream[_readable][_storedError];
  }
  const backpressure = readableStreamDefaultcontrollerHasBackpressure(
    readableController as ReadableStreamDefaultController<O>,
  );
  if (backpressure !== stream[_backpressure]) {
    assert(backpressure === true);
    transformStreamSetBackpressure(stream, true);
  }
}

/**
 * @param {TransformStreamDefaultController} controller
 * @param {any=} e
 */
function transformStreamDefaultControllerError(
  controller: TransformStreamDefaultController,
  e?: unknown,
) {
  transformStreamError(controller[_stream], e);
}

/**
 * @template O
 * @param {TransformStreamDefaultController<O>} controller
 * @param {any} chunk
 * @returns {Promise<void>}
 */
function transformStreamDefaultControllerPerformTransform<O>(
  controller: TransformStreamDefaultController<O>,
  chunk: unknown,
): Promise<void> {
  const transformAlgorithm = controller[_transformAlgorithm];
  if (transformAlgorithm === undefined) {
    // Algorithms were cleared by a concurrent cancel/abort/close.
    return PromiseResolve(undefined);
  }
  if (controller[_isIdentityTransform] === true) {
    // The default transformer forwards the chunk to the readable side
    // unchanged. Enqueue directly, skipping the transformAlgorithm closure,
    // its per-chunk resolved promise, and the rejection-wrapper promise (and
    // with it one microtask hop on the per-chunk critical path).
    try {
      transformStreamDefaultControllerEnqueue(controller, chunk as O);
    } catch (e) {
      return transformPromiseWith(PromiseReject(e), undefined, (r) => {
        transformStreamError(controller[_stream], r);
        throw r;
      });
    }
    return resolvedPromise();
  }
  const transformPromise = transformAlgorithm(chunk as O, controller);
  if (transformPromise === undefined) {
    // The transform completed synchronously (see the transformAlgorithm set up
    // in setUpTransformStreamDefaultControllerFromTransformer): the chunk was
    // already enqueued, so resolve the write without a per-chunk promise or a
    // microtask hop, exactly like the identity-transform fast path above.
    return resolvedPromise();
  }
  return transformPromiseWith(transformPromise, undefined, (r) => {
    transformStreamError(controller[_stream], r);
    throw r;
  });
}

/** @param {TransformStreamDefaultController} controller */
function transformStreamDefaultControllerTerminate(
  controller: TransformStreamDefaultController,
) {
  const stream = controller[_stream];
  const readableController = stream[_readable][_controller];
  readableStreamDefaultControllerClose(
    readableController as ReadableStreamDefaultController,
  );
  const error = new TypeError("The stream has been terminated.");
  transformStreamErrorWritableAndUnblockWrite(stream, error);
}

/**
 * @template I
 * @template O
 * @param {TransformStream<I, O>} stream
 * @param {any=} reason
 * @returns {Promise<void>}
 */
function transformStreamDefaultSinkAbortAlgorithm<I, O>(
  stream: TransformStream<I, O>,
  reason?: unknown,
): Promise<void> {
  const controller = stream[_controller];
  if (controller[_finishPromise] !== undefined) {
    return controller[_finishPromise]!.promise;
  }
  const readable = stream[_readable];
  controller[_finishPromise] = new Deferred();
  const cancelPromise = controller[_cancelAlgorithm](reason);
  transformStreamDefaultControllerClearAlgorithms(controller);
  transformPromiseWith(
    cancelPromise,
    () => {
      if (readable[_state] === "errored") {
        controller[_finishPromise]!.reject(readable[_storedError]);
      } else {
        readableStreamDefaultControllerError(
          readable[_controller] as ReadableStreamDefaultController,
          reason,
        );
        controller[_finishPromise]!.resolve(undefined);
      }
    },
    (r) => {
      readableStreamDefaultControllerError(
        readable[_controller] as ReadableStreamDefaultController,
        r,
      );
      controller[_finishPromise]!.reject(r);
    },
  );
  return controller[_finishPromise]!.promise;
}

/**
 * @template I
 * @template O
 * @param {TransformStream<I, O>} stream
 * @returns {Promise<void>}
 */
function transformStreamDefaultSinkCloseAlgorithm<I, O>(
  stream: TransformStream<I, O>,
): Promise<void> {
  const controller = stream[_controller];
  if (controller[_finishPromise] !== undefined) {
    return controller[_finishPromise]!.promise;
  }
  const readable = stream[_readable];
  controller[_finishPromise] = new Deferred();
  const flushPromise = controller[_flushAlgorithm](controller);
  transformStreamDefaultControllerClearAlgorithms(controller);
  transformPromiseWith(
    flushPromise,
    () => {
      if (readable[_state] === "errored") {
        controller[_finishPromise]!.reject(readable[_storedError]);
      } else {
        readableStreamDefaultControllerClose(
          readable[_controller] as ReadableStreamDefaultController,
        );
        controller[_finishPromise]!.resolve(undefined);
      }
    },
    (r) => {
      readableStreamDefaultControllerError(
        readable[_controller] as ReadableStreamDefaultController,
        r,
      );
      controller[_finishPromise]!.reject(r);
    },
  );
  return controller[_finishPromise]!.promise;
}

/**
 * @template I
 * @template O
 * @param {TransformStream<I, O>} stream
 * @param {I} chunk
 * @returns {Promise<void>}
 */
function transformStreamDefaultSinkWriteAlgorithm<I, O>(
  stream: TransformStream<I, O>,
  chunk: I,
): Promise<void> {
  assert(stream[_writable][_state] === "writable");
  const controller = stream[_controller];
  if (stream[_backpressure] === true) {
    const backpressureChangePromise = stream[_backpressureChangePromise];
    assert(backpressureChangePromise !== undefined);
    return transformPromiseWith(backpressureChangePromise.promise, () => {
      const writable = stream[_writable];
      const state = writable[_state];
      if (state === "erroring") {
        throw writable[_storedError];
      }
      assert(state === "writable");
      return transformStreamDefaultControllerPerformTransform(
        controller,
        chunk,
      );
    });
  }
  return transformStreamDefaultControllerPerformTransform(controller, chunk);
}

/**
 * @template I
 * @template O
 * @param {TransformStream<I, O>} stream
 * @param {any=} reason
 * @returns {Promise<void>}
 */
function transformStreamDefaultSourceCancelAlgorithm<I, O>(
  stream: TransformStream<I, O>,
  reason?: unknown,
): Promise<void> {
  const controller = stream[_controller];
  if (controller[_finishPromise] !== undefined) {
    return controller[_finishPromise]!.promise;
  }
  const writable = stream[_writable];
  controller[_finishPromise] = new Deferred();
  const cancelPromise = controller[_cancelAlgorithm](reason);
  transformStreamDefaultControllerClearAlgorithms(controller);
  transformPromiseWith(
    cancelPromise,
    () => {
      if (writable[_state] === "errored") {
        controller[_finishPromise]!.reject(writable[_storedError]);
      } else {
        writableStreamDefaultControllerErrorIfNeeded(
          writable[_controller],
          reason,
        );
        transformStreamUnblockWrite(stream);
        controller[_finishPromise]!.resolve(undefined);
      }
    },
    (r) => {
      writableStreamDefaultControllerErrorIfNeeded(writable[_controller], r);
      transformStreamUnblockWrite(stream);
      controller[_finishPromise]!.reject(r);
    },
  );
  return controller[_finishPromise]!.promise;
}

/**
 * @param {TransformStream} stream
 * @returns {Promise<void>}
 */
function transformStreamDefaultSourcePullAlgorithm(
  stream: TransformStream,
): Promise<void> {
  assert(stream[_backpressure] === true);
  assert(stream[_backpressureChangePromise] !== undefined);
  transformStreamSetBackpressure(stream, false);
  return stream[_backpressureChangePromise].promise;
}

/**
 * @param {TransformStream} stream
 * @param {any=} e
 */
function transformStreamError(stream: TransformStream, e?: unknown) {
  readableStreamDefaultControllerError(
    stream[_readable][_controller] as ReadableStreamDefaultController,
    e,
  );
  transformStreamErrorWritableAndUnblockWrite(stream, e);
}

/**
 * @param {TransformStream} stream
 * @param {any=} e
 */
function transformStreamErrorWritableAndUnblockWrite(
  stream: TransformStream,
  e?: unknown,
) {
  transformStreamDefaultControllerClearAlgorithms(stream[_controller]);
  writableStreamDefaultControllerErrorIfNeeded(
    stream[_writable][_controller],
    e,
  );
  transformStreamUnblockWrite(stream);
}

/**
 * @param {TransformStream} stream
 * @param {boolean} backpressure
 */
function transformStreamSetBackpressure(
  stream: TransformStream,
  backpressure: boolean,
) {
  assert(stream[_backpressure] !== backpressure);
  if (stream[_backpressureChangePromise] !== undefined) {
    stream[_backpressureChangePromise].resolve(undefined);
  }
  stream[_backpressureChangePromise] = new LazyDeferred();
  stream[_backpressure] = backpressure;
}

/**
 * @param {TransformStream} stream
 */
function transformStreamUnblockWrite(stream: TransformStream) {
  if (stream[_backpressure] === true) {
    transformStreamSetBackpressure(stream, false);
  }
}

/**
 * @param {WritableStream} stream
 * @param {any=} reason
 * @returns {Promise<void>}
 */
function writableStreamAbort(
  stream: WritableStream,
  reason?: unknown,
): Promise<void> {
  let state = stream[_state];
  if (state === "closed" || state === "errored") {
    return PromiseResolve(undefined);
  }
  stream[_controller][_signal][signalAbort](reason);
  state = stream[_state];
  if (state === "closed" || state === "errored") {
    return PromiseResolve(undefined);
  }
  if (stream[_pendingAbortRequest] !== undefined) {
    return stream[_pendingAbortRequest].deferred.promise;
  }
  assert(state === "writable" || state === "erroring");
  let wasAlreadyErroring = false;
  if (state === "erroring") {
    wasAlreadyErroring = true;
    reason = undefined;
  }
  /** @type {Deferred<void>} */
  const deferred: Deferred<void> = new Deferred();
  stream[_pendingAbortRequest] = {
    deferred,
    reason,
    wasAlreadyErroring,
  };
  if (wasAlreadyErroring === false) {
    writableStreamStartErroring(stream, reason);
  }
  return deferred.promise;
}

/**
 * @param {WritableStream} stream
 * @returns {Promise<void>}
 */
function writableStreamAddWriteRequest(stream: WritableStream): Promise<void> {
  assert(isWritableStreamLocked(stream) === true);
  assert(stream[_state] === "writable");
  /** @type {Deferred<void>} */
  const deferred: Deferred<void> = new Deferred();
  stream[_writeRequests].enqueue(deferred);
  return deferred.promise;
}

/**
 * @param {WritableStream} stream
 * @returns {Promise<void>}
 */
function writableStreamClose(stream: WritableStream): Promise<void> {
  const state = stream[_state];
  if (state === "closed" || state === "errored") {
    return PromiseReject(
      new TypeError("Writable stream is closed or errored."),
    );
  }
  assert(state === "writable" || state === "erroring");
  assert(writableStreamCloseQueuedOrInFlight(stream) === false);
  /** @type {Deferred<void>} */
  const deferred: Deferred<void> = new Deferred();
  stream[_closeRequest] = deferred;
  const writer = stream[_writer];
  if (
    writer !== undefined &&
    stream[_backpressure] === true &&
    state === "writable"
  ) {
    writer[_readyPromise].resolve(undefined);
  }
  writableStreamDefaultControllerClose(stream[_controller]);
  return deferred.promise;
}

/**
 * @param {WritableStream} stream
 * @returns {boolean}
 */
function writableStreamCloseQueuedOrInFlight(stream: WritableStream): boolean {
  if (
    stream[_closeRequest] === undefined &&
    stream[_inFlightCloseRequest] === undefined
  ) {
    return false;
  }
  return true;
}

/**
 * @param {WritableStream} stream
 * @param {any=} error
 */
function writableStreamDealWithRejection(
  stream: WritableStream,
  error?: unknown,
) {
  const state = stream[_state];
  if (state === "writable") {
    writableStreamStartErroring(stream, error);
    return;
  }
  assert(state === "erroring");
  writableStreamFinishErroring(stream);
}

/**
 * @template W
 * @param {WritableStreamDefaultController<W>} controller
 */
function writableStreamDefaultControllerAdvanceQueueIfNeeded<W>(
  controller: WritableStreamDefaultController<W>,
) {
  const stream = controller[_stream];
  if (controller[_started] === false) {
    return;
  }
  if (stream[_inFlightWriteRequest] !== undefined) {
    return;
  }
  const state = stream[_state];
  assert(state !== "closed" && state !== "errored");
  if (state === "erroring") {
    writableStreamFinishErroring(stream);
    return;
  }
  if (controller[_queue].size === 0) {
    return;
  }
  const value = peekQueueValue(controller);
  if (value === _close) {
    writableStreamDefaultControllerProcessClose(controller);
  } else {
    writableStreamDefaultControllerProcessWrite(controller, value);
  }
}

function writableStreamDefaultControllerClearAlgorithms(
  controller: WritableStreamDefaultController,
) {
  controller[_writeAlgorithm] = undefined as never;
  controller[_closeAlgorithm] = undefined as never;
  controller[_abortAlgorithm] = undefined as never;
  controller[_strategySizeAlgorithm] = undefined as never;
}

/** @param {WritableStreamDefaultController} controller */
function writableStreamDefaultControllerClose(
  controller: WritableStreamDefaultController,
) {
  enqueueValueWithSize(controller, _close, 0);
  writableStreamDefaultControllerAdvanceQueueIfNeeded(controller);
}

/**
 * @param {WritableStreamDefaultController} controller
 * @param {any} error
 */
function writableStreamDefaultControllerError(
  controller: WritableStreamDefaultController,
  error: unknown,
) {
  const stream = controller[_stream];
  assert(stream[_state] === "writable");
  writableStreamDefaultControllerClearAlgorithms(controller);
  writableStreamStartErroring(stream, error);
}

/**
 * @param {WritableStreamDefaultController} controller
 * @param {any} error
 */
function writableStreamDefaultControllerErrorIfNeeded(
  controller: WritableStreamDefaultController,
  error: unknown,
) {
  if (controller[_stream][_state] === "writable") {
    writableStreamDefaultControllerError(controller, error);
  }
}

/**
 * @param {WritableStreamDefaultController} controller
 * @returns {boolean}
 */
function writableStreamDefaultControllerGetBackpressure(
  controller: WritableStreamDefaultController,
): boolean {
  const desiredSize = writableStreamDefaultControllerGetDesiredSize(controller);
  return desiredSize <= 0;
}

/**
 * @template W
 * @param {WritableStreamDefaultController<W>} controller
 * @param {W} chunk
 * @returns {number}
 */
function writableStreamDefaultControllerGetChunkSize<W>(
  controller: WritableStreamDefaultController<W>,
  chunk: W,
): number {
  if (controller[_strategySizeAlgorithm] === defaultSizeAlgorithm) {
    return 1;
  }
  let value;
  try {
    value = controller[_strategySizeAlgorithm](chunk);
  } catch (e) {
    writableStreamDefaultControllerErrorIfNeeded(controller, e);
    return 1;
  }
  return value;
}

/**
 * @param {WritableStreamDefaultController} controller
 * @returns {number}
 */
function writableStreamDefaultControllerGetDesiredSize(
  controller: WritableStreamDefaultController,
): number {
  return controller[_strategyHWM] - controller[_queueTotalSize];
}

/** @param {WritableStreamDefaultController} controller */
function writableStreamDefaultControllerProcessClose(
  controller: WritableStreamDefaultController,
) {
  const stream = controller[_stream];
  writableStreamMarkCloseRequestInFlight(stream);
  dequeueValue(controller);
  assert(controller[_queue].size === 0);
  const sinkClosePromise = controller[_closeAlgorithm]();
  writableStreamDefaultControllerClearAlgorithms(controller);
  uponPromise(
    sinkClosePromise,
    () => {
      writableStreamFinishInFlightClose(stream);
    },
    (reason) => {
      writableStreamFinishInFlightCloseWithError(stream, reason);
    },
  );
}

/**
 * @template W
 * @param {WritableStreamDefaultController<W>} controller
 * @param {W} chunk
 */
function writableStreamDefaultControllerProcessWrite<W>(
  controller: WritableStreamDefaultController<W>,
  chunk: W,
) {
  const stream = controller[_stream];
  writableStreamMarkFirstWriteRequestInFlight(stream);
  const sinkWritePromise = controller[_writeAlgorithm](chunk, controller);
  // The reaction handlers are created once per controller (lazily, so
  // never-written streams don't pay for them) instead of per chunk. They
  // include the assertion-rethrow wrapping that uponPromise() would
  // otherwise re-create on every call.
  if (controller[_onSinkWriteFulfilled] === undefined) {
    controller[_onSinkWriteFulfilled] = () => {
      try {
        writableStreamFinishInFlightWrite(stream);
        const state = stream[_state];
        assert(state === "writable" || state === "erroring");
        dequeueValue(controller);
        if (
          writableStreamCloseQueuedOrInFlight(stream) === false &&
          state === "writable"
        ) {
          const backpressure =
            writableStreamDefaultControllerGetBackpressure(controller);
          writableStreamUpdateBackpressure(stream, backpressure);
        }
        writableStreamDefaultControllerAdvanceQueueIfNeeded(controller);
      } catch (e) {
        rethrowAssertionErrorRejection(e);
      }
    };
    controller[_onSinkWriteRejected] = (reason) => {
      try {
        if (stream[_state] === "writable") {
          writableStreamDefaultControllerClearAlgorithms(controller);
        }
        writableStreamFinishInFlightWriteWithError(stream, reason);
      } catch (e) {
        rethrowAssertionErrorRejection(e);
      }
    };
  }
  PromisePrototypeThen(
    sinkWritePromise,
    controller[_onSinkWriteFulfilled],
    controller[_onSinkWriteRejected],
  );
}

/**
 * @template W
 * @param {WritableStreamDefaultController<W>} controller
 * @param {W} chunk
 * @param {number} chunkSize
 */
function writableStreamDefaultControllerWrite<W>(
  controller: WritableStreamDefaultController<W>,
  chunk: W,
  chunkSize: number,
) {
  try {
    enqueueValueWithSize(controller, chunk, chunkSize);
  } catch (e) {
    writableStreamDefaultControllerErrorIfNeeded(controller, e);
    return;
  }
  const stream = controller[_stream];
  if (
    writableStreamCloseQueuedOrInFlight(stream) === false &&
    stream[_state] === "writable"
  ) {
    const backpressure =
      writableStreamDefaultControllerGetBackpressure(controller);
    writableStreamUpdateBackpressure(stream, backpressure);
  }
  writableStreamDefaultControllerAdvanceQueueIfNeeded(controller);
}

/**
 * @param {WritableStreamDefaultWriter} writer
 * @param {any=} reason
 * @returns {Promise<void>}
 */
function writableStreamDefaultWriterAbort(
  writer: WritableStreamDefaultWriter,
  reason?: unknown,
): Promise<void> {
  const stream = writer[_stream];
  assert(stream !== undefined);
  return writableStreamAbort(stream, reason);
}

/**
 * @param {WritableStreamDefaultWriter} writer
 * @returns {Promise<void>}
 */
function writableStreamDefaultWriterClose(
  writer: WritableStreamDefaultWriter,
): Promise<void> {
  const stream = writer[_stream];
  assert(stream !== undefined);
  return writableStreamClose(stream);
}

/**
 * @param {WritableStreamDefaultWriter} writer
 * @returns {Promise<void>}
 */
function writableStreamDefaultWriterCloseWithErrorPropagation(
  writer: WritableStreamDefaultWriter,
): Promise<void> {
  const stream = writer[_stream];
  assert(stream !== undefined);
  const state = stream[_state];
  if (
    writableStreamCloseQueuedOrInFlight(stream) === true ||
    state === "closed"
  ) {
    return PromiseResolve(undefined);
  }
  if (state === "errored") {
    return PromiseReject(stream[_storedError]);
  }
  assert(state === "writable" || state === "erroring");
  return writableStreamDefaultWriterClose(writer);
}

/**
 * @param {WritableStreamDefaultWriter} writer
 * @param {any=} error
 */
function writableStreamDefaultWriterEnsureClosedPromiseRejected(
  writer: WritableStreamDefaultWriter,
  error?: unknown,
) {
  if (writer[_closedPromise].state !== "pending") {
    writer[_closedPromise] = new Deferred();
  }
  // Mark the promise as handled before rejecting it. Otherwise the rejection is
  // momentarily observable as unhandled, which trips a debugger configured to
  // "pause on uncaught exceptions". See https://github.com/denoland/deno/issues/18513
  setPromiseIsHandledToTrue(writer[_closedPromise].promise);
  writer[_closedPromise].reject(error);
}

/**
 * @param {WritableStreamDefaultWriter} writer
 * @param {any=} error
 */
function writableStreamDefaultWriterEnsureReadyPromiseRejected(
  writer: WritableStreamDefaultWriter,
  error?: unknown,
) {
  if (writer[_readyPromise].state !== "pending") {
    writer[_readyPromise] = new Deferred();
  }
  // Mark the promise as handled before rejecting it. Otherwise the rejection is
  // momentarily observable as unhandled, which trips a debugger configured to
  // "pause on uncaught exceptions". See https://github.com/denoland/deno/issues/18513
  setPromiseIsHandledToTrue(writer[_readyPromise].promise);
  writer[_readyPromise].reject(error);
}

/**
 * @param {WritableStreamDefaultWriter} writer
 * @returns {number | null}
 */
function writableStreamDefaultWriterGetDesiredSize(
  writer: WritableStreamDefaultWriter,
): number | null {
  const stream = writer[_stream];
  const state = stream[_state];
  if (state === "errored" || state === "erroring") {
    return null;
  }
  if (state === "closed") {
    return 0;
  }
  return writableStreamDefaultControllerGetDesiredSize(stream[_controller]);
}

/** @param {WritableStreamDefaultWriter} writer */
function writableStreamDefaultWriterRelease(
  writer: WritableStreamDefaultWriter,
) {
  const stream = writer[_stream];
  assert(stream !== undefined);
  assert(stream[_writer] === writer);
  const releasedError = new TypeError("The writer has already been released.");
  writableStreamDefaultWriterEnsureReadyPromiseRejected(writer, releasedError);
  writableStreamDefaultWriterEnsureClosedPromiseRejected(writer, releasedError);
  stream[_writer] = undefined as never;
  writer[_stream] = undefined as never;
}

/**
 * @template W
 * @param {WritableStreamDefaultWriter<W>} writer
 * @param {W} chunk
 * @returns {Promise<void>}
 */
function writableStreamDefaultWriterWrite<W>(
  writer: WritableStreamDefaultWriter<W>,
  chunk: W,
): Promise<void> {
  const stream = writer[_stream];
  assert(stream !== undefined);
  const controller = stream[_controller];
  const chunkSize = writableStreamDefaultControllerGetChunkSize(
    controller,
    chunk,
  );
  if (stream !== writer[_stream]) {
    return PromiseReject(new TypeError("Writer's stream is unexpected."));
  }
  const state = stream[_state];
  if (state === "errored") {
    return PromiseReject(stream[_storedError]);
  }
  if (
    writableStreamCloseQueuedOrInFlight(stream) === true ||
    state === "closed"
  ) {
    return PromiseReject(new TypeError("The stream is closing or is closed."));
  }
  if (state === "erroring") {
    return PromiseReject(stream[_storedError]);
  }
  assert(state === "writable");
  const promise = writableStreamAddWriteRequest(stream);
  writableStreamDefaultControllerWrite(controller, chunk, chunkSize);
  return promise;
}

/** @param {WritableStream} stream */
function writableStreamFinishErroring(stream: WritableStream) {
  assert(stream[_state] === "erroring");
  assert(writableStreamHasOperationMarkedInFlight(stream) === false);
  stream[_state] = "errored";
  stream[_controller][_errorSteps]();
  const storedError = stream[_storedError];
  const writeRequests = stream[_writeRequests];
  stream[_writeRequests] = new Queue();
  while (writeRequests.size !== 0) {
    writeRequests.dequeue()!.reject(storedError);
  }
  if (stream[_pendingAbortRequest] === undefined) {
    writableStreamRejectCloseAndClosedPromiseIfNeeded(stream);
    return;
  }
  const abortRequest = stream[_pendingAbortRequest];
  stream[_pendingAbortRequest] = undefined;
  if (abortRequest.wasAlreadyErroring === true) {
    abortRequest.deferred.reject(storedError);
    writableStreamRejectCloseAndClosedPromiseIfNeeded(stream);
    return;
  }
  const promise = stream[_controller][_abortSteps](abortRequest.reason);
  uponPromise(
    promise,
    () => {
      abortRequest.deferred.resolve(undefined);
      writableStreamRejectCloseAndClosedPromiseIfNeeded(stream);
    },
    (reason) => {
      abortRequest.deferred.reject(reason);
      writableStreamRejectCloseAndClosedPromiseIfNeeded(stream);
    },
  );
}

/** @param {WritableStream} stream */
function writableStreamFinishInFlightClose(stream: WritableStream) {
  assert(stream[_inFlightCloseRequest] !== undefined);
  stream[_inFlightCloseRequest].resolve(undefined);
  stream[_inFlightCloseRequest] = undefined;
  const state = stream[_state];
  assert(state === "writable" || state === "erroring");
  if (state === "erroring") {
    stream[_storedError] = undefined;
    if (stream[_pendingAbortRequest] !== undefined) {
      stream[_pendingAbortRequest].deferred.resolve(undefined);
      stream[_pendingAbortRequest] = undefined;
    }
  }
  stream[_state] = "closed";
  const writer = stream[_writer];
  if (writer !== undefined) {
    writer[_closedPromise].resolve(undefined);
  }
  stream[_isClosedPromise].resolve?.();
  assert(stream[_pendingAbortRequest] === undefined);
  assert(stream[_storedError] === undefined);
}

/**
 * @param {WritableStream} stream
 * @param {any=} error
 */
function writableStreamFinishInFlightCloseWithError(
  stream: WritableStream,
  error?: unknown,
) {
  assert(stream[_inFlightCloseRequest] !== undefined);
  stream[_inFlightCloseRequest].reject(error);
  stream[_inFlightCloseRequest] = undefined;
  assert(stream[_state] === "writable" || stream[_state] === "erroring");
  if (stream[_pendingAbortRequest] !== undefined) {
    stream[_pendingAbortRequest].deferred.reject(error);
    stream[_pendingAbortRequest] = undefined;
  }
  writableStreamDealWithRejection(stream, error);
}

/** @param {WritableStream} stream */
function writableStreamFinishInFlightWrite(stream: WritableStream) {
  assert(stream[_inFlightWriteRequest] !== undefined);
  stream[_inFlightWriteRequest].resolve(undefined);
  stream[_inFlightWriteRequest] = undefined;
}

/**
 * @param {WritableStream} stream
 * @param {any=} error
 */
function writableStreamFinishInFlightWriteWithError(
  stream: WritableStream,
  error?: unknown,
) {
  assert(stream[_inFlightWriteRequest] !== undefined);
  stream[_inFlightWriteRequest].reject(error);
  stream[_inFlightWriteRequest] = undefined;
  assert(stream[_state] === "writable" || stream[_state] === "erroring");
  writableStreamDealWithRejection(stream, error);
}

/**
 * @param {WritableStream} stream
 * @returns {boolean}
 */
function writableStreamHasOperationMarkedInFlight(
  stream: WritableStream,
): boolean {
  if (
    stream[_inFlightWriteRequest] === undefined &&
    stream[_inFlightCloseRequest] === undefined
  ) {
    return false;
  }
  return true;
}

/** @param {WritableStream} stream */
function writableStreamMarkCloseRequestInFlight(stream: WritableStream) {
  assert(stream[_inFlightCloseRequest] === undefined);
  assert(stream[_closeRequest] !== undefined);
  stream[_inFlightCloseRequest] = stream[_closeRequest];
  stream[_closeRequest] = undefined;
}

/**
 * @template W
 * @param {WritableStream<W>} stream
 */
function writableStreamMarkFirstWriteRequestInFlight<W>(
  stream: WritableStream<W>,
) {
  assert(stream[_inFlightWriteRequest] === undefined);
  assert(stream[_writeRequests].size);
  const writeRequest = stream[_writeRequests].dequeue()!;
  stream[_inFlightWriteRequest] = writeRequest;
}

/** @param {WritableStream} stream */
function writableStreamRejectCloseAndClosedPromiseIfNeeded(
  stream: WritableStream,
) {
  assert(stream[_state] === "errored");
  if (stream[_closeRequest] !== undefined) {
    assert(stream[_inFlightCloseRequest] === undefined);
    stream[_closeRequest].reject(stream[_storedError]);
    stream[_closeRequest] = undefined;
  }

  stream[_isClosedPromise].reject(stream[_storedError]);
  setPromiseIsHandledToTrue(stream[_isClosedPromise].promise);

  const writer = stream[_writer];
  if (writer !== undefined) {
    writer[_closedPromise].reject(stream[_storedError]);
    setPromiseIsHandledToTrue(writer[_closedPromise].promise);
  }
}

/**
 * @param {WritableStream} stream
 * @param {any=} reason
 */
function writableStreamStartErroring(stream: WritableStream, reason?: unknown) {
  assert(stream[_storedError] === undefined);
  assert(stream[_state] === "writable");
  const controller = stream[_controller];
  assert(controller !== undefined);
  stream[_state] = "erroring";
  stream[_storedError] = reason;
  const writer = stream[_writer];
  if (writer !== undefined) {
    writableStreamDefaultWriterEnsureReadyPromiseRejected(writer, reason);
  }
  if (
    writableStreamHasOperationMarkedInFlight(stream) === false &&
    controller[_started] === true
  ) {
    writableStreamFinishErroring(stream);
  }
}

/**
 * @param {WritableStream} stream
 * @param {boolean} backpressure
 */
function writableStreamUpdateBackpressure(
  stream: WritableStream,
  backpressure: boolean,
) {
  assert(stream[_state] === "writable");
  assert(writableStreamCloseQueuedOrInFlight(stream) === false);
  const writer = stream[_writer];
  if (writer !== undefined && backpressure !== stream[_backpressure]) {
    if (backpressure === true) {
      writer[_readyPromise] = new Deferred();
    } else {
      assert(backpressure === false);
      writer[_readyPromise].resolve(undefined);
    }
  }
  stream[_backpressure] = backpressure;
}

/** @type {AsyncIterator<unknown, unknown>} */
const asyncIteratorPrototype: AsyncIterator<unknown, unknown> =
  ObjectGetPrototypeOf(AsyncGeneratorPrototype);

const _iteratorNext: unique symbol = Symbol("[[iteratorNext]]") as never;
const _iteratorFinished: unique symbol = Symbol(
  "[[iteratorFinished]]",
) as never;

class ReadableStreamAsyncIteratorReadRequest {
  #reader: ReadableStreamDefaultReader;
  #promise: Deferred<IteratorResult<unknown>>;

  constructor(
    reader: ReadableStreamDefaultReader,
    promise: Deferred<IteratorResult<unknown>>,
  ) {
    this.#reader = reader;
    this.#promise = promise;
  }

  chunkSteps(chunk: unknown) {
    this.#reader[_iteratorNext] = null;
    this.#promise.resolve({ value: chunk, done: false });
  }

  closeSteps() {
    this.#reader[_iteratorNext] = null;
    this.#reader[_iteratorFinished] = true;
    readableStreamDefaultReaderRelease(this.#reader);
    this.#promise.resolve({ value: undefined, done: true });
  }

  errorSteps(e: unknown) {
    this.#reader[_iteratorNext] = null;
    this.#reader[_iteratorFinished] = true;
    readableStreamDefaultReaderRelease(this.#reader);
    this.#promise.reject(e);
  }
}

/**
 * The generic (async) path for the default async iterator's next(): allocate a
 * Deferred + read request and hand it to the reader. Hoisted out of next() so
 * the closure isn't allocated on every iteration, and reused by the chained
 * (concurrent next()) path.
 * @param {ReadableStreamDefaultReader} reader
 * @returns {Promise<IteratorResult<unknown>>}
 */
function readableStreamAsyncIteratorNextSteps(
  reader: ReadableStreamDefaultReader,
): Promise<IteratorResult<unknown>> {
  if (reader[_iteratorFinished]) {
    return PromiseResolve({ value: undefined, done: true });
  }

  if (reader[_stream] === undefined) {
    return PromiseReject(
      new TypeError(
        "Cannot get the next iteration result once the reader has been released.",
      ),
    );
  }

  /** @type {Deferred<IteratorResult<unknown>>} */
  const promise: Deferred<IteratorResult<unknown>> = new Deferred();
  // internal values (_iteratorNext & _iteratorFinished) are modified inside
  // ReadableStreamAsyncIteratorReadRequest methods
  // see: https://webidl.spec.whatwg.org/#es-default-asynchronous-iterator-object
  const readRequest = new ReadableStreamAsyncIteratorReadRequest(
    reader,
    promise,
  );

  readableStreamDefaultReaderRead(reader, readRequest);
  // The extra PromisePrototypeThen hop is load-bearing, not redundant: for a
  // lazily-pulling source the queue is empty here, so the read triggers pull()
  // and the controller schedules a follow-up pull a microtask later. This hop
  // delays next()'s resolution by that one tick so the follow-up pull is
  // observed before the consumer acts on the result (e.g. calls return() to
  // cancel). Returning promise.promise directly resolves a tick too early and
  // drops that pull -- see WPT streams async-iterator "next() ...; return()".
  return PromisePrototypeThen(promise.promise) as Promise<
    IteratorResult<unknown>
  >;
}

/** @type {AsyncIterator<unknown>} */
const readableStreamAsyncIteratorPrototype: AsyncIterator<unknown> =
  ObjectSetPrototypeOf(
    {
      /** @returns {Promise<IteratorResult<unknown>>} */
      next(): Promise<IteratorResult<unknown>> {
        /** @type {ReadableStreamDefaultReader} */
        const reader: ReadableStreamDefaultReader = this[_reader];

        // A prior next() is still in flight: chain after it so iteration results are
        // delivered in call order (per the WebIDL default async iterator).
        const ongoing = reader[_iteratorNext];
        if (ongoing) {
          return (reader[_iteratorNext] = PromisePrototypeThen(
            ongoing,
            () => readableStreamAsyncIteratorNextSteps(reader),
            () => readableStreamAsyncIteratorNextSteps(reader),
          ) as Promise<IteratorResult<unknown>>);
        }

        // Sync fast path: nothing in flight, stream readable, default (non-byte)
        // controller with a chunk already queued. Mirrors
        // ReadableStreamDefaultReader.read()'s fast path, skips allocating a
        // Deferred, a ReadRequest object, and a microtask hop, and leaves
        // _iteratorNext null so subsequent iterations stay on this path.
        const stream = reader[_stream];
        if (stream !== undefined && stream[_state] === "readable") {
          const controller = stream[
            _controller
          ] as ReadableStreamDefaultController;
          if (
            controller[_pendingPullIntos] === undefined &&
            controller[_queue].size !== 0
          ) {
            stream[_disturbed] = true;
            const chunk = dequeueValue(controller);
            if (controller[_closeRequested] && controller[_queue].size === 0) {
              readableStreamDefaultControllerClearAlgorithms(controller);
              readableStreamClose(stream);
            } else {
              readableStreamDefaultControllerCallPullIfNeeded(controller);
            }
            return PromiseResolve({ value: chunk, done: false });
          }
        }

        return (reader[_iteratorNext] =
          readableStreamAsyncIteratorNextSteps(reader));
      },
      /**
       * @param {unknown} arg
       * @returns {Promise<IteratorResult<unknown>>}
       */
      return(arg: unknown) {
        /** @type {ReadableStreamDefaultReader} */
        const reader: ReadableStreamDefaultReader = this[_reader];
        const returnSteps = () => {
          if (reader[_iteratorFinished]) {
            return PromiseResolve({ value: arg, done: true });
          }
          reader[_iteratorFinished] = true;

          if (reader[_stream] === undefined) {
            return PromiseResolve({ value: undefined, done: true });
          }
          assert(reader[_readRequests].size === 0);
          if (this[_preventCancel] === false) {
            const result = readableStreamReaderGenericCancel(reader, arg);
            readableStreamDefaultReaderRelease(reader);
            return result;
          }
          readableStreamDefaultReaderRelease(reader);
          return PromiseResolve({ value: undefined, done: true });
        };

        reader[_iteratorNext] = reader[_iteratorNext]
          ? PromisePrototypeThen(
              reader[_iteratorNext],
              returnSteps,
              returnSteps,
            )
          : returnSteps();
        return PromisePrototypeThen(reader[_iteratorNext], () => ({
          value: arg,
          done: true,
        }));
      },
    },
    asyncIteratorPrototype,
  );

class ByteLengthQueuingStrategy {
  declare [_brand]: typeof _brand;
  declare [_globalObject]: typeof globalThis;
  declare [_highWaterMark]: number;
  /** @param {{ highWaterMark: number }} init */
  constructor(init: { highWaterMark: number }) {
    const prefix = "Failed to construct 'ByteLengthQueuingStrategy'";
    webidl.requiredArguments(arguments.length, 1, prefix);
    init = webidl.converters.QueuingStrategyInit(init, prefix, "Argument 1");
    this[_brand] = _brand;
    this[_globalObject] = globalThis;
    this[_highWaterMark] = init.highWaterMark;
  }

  /** @returns {number} */
  get highWaterMark(): number {
    webidl.assertBranded(this, ByteLengthQueuingStrategyPrototype);
    return this[_highWaterMark];
  }

  /** @returns {(chunk: ArrayBufferView) => number} */
  get size(): (chunk: ArrayBufferView) => number {
    webidl.assertBranded(this, ByteLengthQueuingStrategyPrototype);
    initializeByteLengthSizeFunction(this[_globalObject]);
    return WeakMapPrototypeGet(byteSizeFunctionWeakMap, this[_globalObject]);
  }

  [_privateCustomInspect](
    inspect: (value: unknown, options?: unknown) => string,
    inspectOptions: unknown,
  ) {
    return inspect(
      createFilteredInspectProxy({
        object: this,
        evaluate: ObjectPrototypeIsPrototypeOf(
          ByteLengthQueuingStrategyPrototype,
          this,
        ),
        keys: ["highWaterMark", "size"],
      }),
      inspectOptions,
    );
  }
}

webidl.configureInterface(ByteLengthQueuingStrategy);
const ByteLengthQueuingStrategyPrototype = ByteLengthQueuingStrategy.prototype;

/** @type {WeakMap<typeof globalThis, (chunk: ArrayBufferView) => number>} */
const byteSizeFunctionWeakMap: WeakMap<
  typeof globalThis,
  (chunk: ArrayBufferView) => number
> = new SafeWeakMap();

function initializeByteLengthSizeFunction(globalObject: object) {
  if (WeakMapPrototypeHas(byteSizeFunctionWeakMap, globalObject)) {
    return;
  }
  // eslint-disable-next-line deno-internal/prefer-primordials -- the spec's byte length size function reads `byteLength` from any chunk (TypedArray or DataView) by property get
  const size = (chunk: ArrayBufferView) => chunk.byteLength;
  WeakMapPrototypeSet(byteSizeFunctionWeakMap, globalObject, size);
}

class CountQueuingStrategy {
  declare [_brand]: typeof _brand;
  declare [_globalObject]: typeof globalThis;
  declare [_highWaterMark]: number;
  /** @param {{ highWaterMark: number }} init */
  constructor(init: { highWaterMark: number }) {
    const prefix = "Failed to construct 'CountQueuingStrategy'";
    webidl.requiredArguments(arguments.length, 1, prefix);
    init = webidl.converters.QueuingStrategyInit(init, prefix, "Argument 1");
    this[_brand] = _brand;
    this[_globalObject] = globalThis;
    this[_highWaterMark] = init.highWaterMark;
  }

  /** @returns {number} */
  get highWaterMark(): number {
    webidl.assertBranded(this, CountQueuingStrategyPrototype);
    return this[_highWaterMark];
  }

  /** @returns {(chunk: unknown) => 1} */
  get size(): (chunk: unknown) => 1 {
    webidl.assertBranded(this, CountQueuingStrategyPrototype);
    initializeCountSizeFunction(this[_globalObject]);
    return WeakMapPrototypeGet(countSizeFunctionWeakMap, this[_globalObject]);
  }

  [_privateCustomInspect](
    inspect: (value: unknown, options?: unknown) => string,
    inspectOptions: unknown,
  ) {
    return inspect(
      createFilteredInspectProxy({
        object: this,
        evaluate: ObjectPrototypeIsPrototypeOf(
          CountQueuingStrategyPrototype,
          this,
        ),
        keys: ["highWaterMark", "size"],
      }),
      inspectOptions,
    );
  }
}

webidl.configureInterface(CountQueuingStrategy);
const CountQueuingStrategyPrototype = CountQueuingStrategy.prototype;

/** @type {WeakMap<typeof globalThis, () => 1>} */
const countSizeFunctionWeakMap: WeakMap<typeof globalThis, () => 1> =
  new SafeWeakMap();

/** @param {typeof globalThis} globalObject */
function initializeCountSizeFunction(globalObject: typeof globalThis) {
  if (WeakMapPrototypeHas(countSizeFunctionWeakMap, globalObject)) {
    return;
  }
  const size = () => 1;
  WeakMapPrototypeSet(countSizeFunctionWeakMap, globalObject, size);
}

const _resourceBacking: unique symbol = Symbol("[[resourceBacking]]") as never;
// This distinction exists to prevent unrefable streams being used in
// regular fast streams that are unaware of refability
const _resourceBackingUnrefable: unique symbol = Symbol(
  "[[resourceBackingUnrefable]]",
) as never;
/** @template R */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the default type argument is any, as in lib.dom: a bare `ReadableStream` has to accept streams of every chunk type, and these classes are invariant in it
class ReadableStream<R = any> {
  declare [_brand]: typeof _brand;
  /** @type {ReadableStreamDefaultController | ReadableByteStreamController} */
  [_controller]!:
    ReadableStreamDefaultController | ReadableByteStreamController;
  /** @type {boolean} */
  [_detached]!: boolean;
  /** @type {boolean} */
  [_disturbed]!: boolean;
  /** @type {ReadableStreamDefaultReader | ReadableStreamBYOBReader} */
  [_reader]!: ReadableStreamDefaultReader | ReadableStreamBYOBReader;
  /** @type {"readable" | "closed" | "errored"} */
  [_state]!: "readable" | "closed" | "errored";
  /** @type {any} */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the stored error is any JS value that callers inspect (message, code) after checking the state
  [_storedError]!: any;
  /** @type {{ rid: number, autoClose: boolean } | null} */
  [_resourceBacking]: ResourceBacking | null = null;
  /** @type {Deferred<void>} */
  [_isClosedPromise]!: Deferred<void>;

  [core.hostObjectBrand] = "ReadableStream";

  /**
   * @param {UnderlyingSource=} underlyingSource
   * @param {QueuingStrategy<R>=} strategy
   */
  constructor(
    rawUnderlyingSource: unknown = undefined,
    rawStrategy: unknown = undefined,
  ) {
    if (rawUnderlyingSource === _brand) {
      this[_brand] = _brand;
      return;
    }

    const prefix = "Failed to construct 'ReadableStream'";
    const underlyingSource = (
      rawUnderlyingSource !== undefined
        ? webidl.converters.object(rawUnderlyingSource, prefix, "Argument 1")
        : null
    ) as UnderlyingSource;
    const strategy: QueuingStrategy<R> =
      rawStrategy !== undefined
        ? webidl.converters.QueuingStrategy(rawStrategy, prefix, "Argument 2")
        : {};

    const underlyingSourceDict =
      underlyingSource !== undefined
        ? webidl.converters.UnderlyingSource(
            underlyingSource,
            prefix,
            "underlyingSource",
          )
        : {};
    this[_brand] = _brand;

    initializeReadableStream(this);
    if (underlyingSourceDict.type === "bytes") {
      if (strategy.size !== undefined) {
        throw new RangeError(
          `${prefix}: When underlying source is "bytes", strategy.size must be 'undefined'`,
        );
      }
      const highWaterMark = extractHighWaterMark(strategy, 0);
      setUpReadableByteStreamControllerFromUnderlyingSource(
        this,
        underlyingSource,
        underlyingSourceDict,
        highWaterMark,
      );
    } else {
      const sizeAlgorithm = extractSizeAlgorithm(strategy);
      const highWaterMark = extractHighWaterMark(strategy, 1);
      setUpReadableStreamDefaultControllerFromUnderlyingSource(
        this,
        underlyingSource,
        underlyingSourceDict,
        highWaterMark,
        sizeAlgorithm,
      );
    }
  }

  static from(rawAsyncIterable: unknown) {
    const prefix = "Failed to execute 'ReadableStream.from'";
    webidl.requiredArguments(arguments.length, 1, prefix);
    // https://streams.spec.whatwg.org/#rs-from
    // IDL: static ReadableStream from(async_sequence<any> asyncIterable);
    const asyncIterable = webidl.converters["async_sequence<any>"](
      rawAsyncIterable,
      prefix,
      "Argument 1",
    );
    // Let iterator be the result of opening an async sequence asyncIterable.
    const iter = asyncIterable.open();

    const stream = createReadableStream(
      noop,
      async () => {
        // Let nextPromise be the result of getting the next value of iterator.
        // eslint-disable-next-line deno-internal/prefer-primordials -- iterates the user-supplied async iterator, as the ReadableStream.from algorithm requires
        const res = await iter.next();
        if (res.done) {
          // end of iteration
          readableStreamDefaultControllerClose(
            stream[_controller] as ReadableStreamDefaultController,
          );
        } else {
          // CreateAsyncFromSyncIterator (used for sync sources) already awaits
          // yielded promises; do not await again here.
          readableStreamDefaultControllerEnqueue(
            stream[_controller] as ReadableStreamDefaultController,
            res.value,
          );
        }
      },
      async (reason) => {
        // Return the result of closing iterator with reason.
        // eslint-disable-next-line deno-internal/prefer-primordials -- iterates the user-supplied async iterator, as the ReadableStream.from algorithm requires
        await iter.return(reason);
      },
      0,
    );
    return stream;
  }

  /** @returns {boolean} */
  get locked(): boolean {
    webidl.assertBranded(this, ReadableStreamPrototype);
    return isReadableStreamLocked(this);
  }

  /**
   * @param {any=} reason
   * @returns {Promise<void>}
   */
  cancel(reason: unknown = undefined): Promise<void> {
    try {
      webidl.assertBranded(this, ReadableStreamPrototype);
      if (reason !== undefined) {
        reason = webidl.converters.any(reason);
      }
    } catch (err) {
      return PromiseReject(err);
    }
    if (isReadableStreamLocked(this)) {
      return PromiseReject(
        new TypeError("Cannot cancel a locked ReadableStream."),
      );
    }
    return readableStreamCancel(this, reason);
  }

  /**
   * @param {ReadableStreamGetReaderOptions=} options
   * @returns {ReadableStreamDefaultReader<R> | ReadableStreamBYOBReader}
   */
  getReader(
    options: ReadableStreamGetReaderOptions | undefined = undefined,
  ): ReadableStreamDefaultReader<R> | ReadableStreamBYOBReader {
    webidl.assertBranded(this, ReadableStreamPrototype);
    const prefix = "Failed to execute 'getReader' on 'ReadableStream'";
    if (options === undefined) {
      return acquireReadableStreamDefaultReader(this);
    }
    options = webidl.converters.ReadableStreamGetReaderOptions(
      options,
      prefix,
      "Argument 1",
    ) as ReadableStreamGetReaderOptions;
    if (options.mode === undefined) {
      return acquireReadableStreamDefaultReader(this);
    } else {
      assert(options.mode === "byob");
      return acquireReadableStreamBYOBReader(this);
    }
  }

  /**
   * @template T
   * @param {{ readable: ReadableStream<T>, writable: WritableStream<R> }} transform
   * @param {PipeOptions=} options
   * @returns {ReadableStream<T>}
   */
  pipeThrough<T>(
    transform: { readable: ReadableStream<T>; writable: WritableStream<R> },
    options: Partial<PipeOptions> | undefined = undefined,
  ): ReadableStream<T> {
    webidl.assertBranded(this, ReadableStreamPrototype);
    const prefix = "Failed to execute 'pipeThrough' on 'ReadableStream'";
    webidl.requiredArguments(arguments.length, 1, prefix);
    transform = webidl.converters.ReadableWritablePair(
      transform,
      prefix,
      "Argument 1",
    );
    options = webidl.converters.StreamPipeOptions(
      options,
      prefix,
      "Argument 2",
    ) as PipeOptions;
    const { readable, writable } = transform;
    const { preventClose, preventAbort, preventCancel, signal } =
      options as PipeOptions;
    if (isReadableStreamLocked(this)) {
      throw new TypeError("ReadableStream is already locked");
    }
    if (isWritableStreamLocked(writable)) {
      throw new TypeError("Target WritableStream is already locked");
    }
    const promise = readableStreamPipeTo(
      this,
      writable,
      preventClose,
      preventAbort,
      preventCancel,
      signal,
    );
    setPromiseIsHandledToTrue(promise);
    return readable;
  }

  /**
   * @param {WritableStream<R>} destination
   * @param {PipeOptions=} options
   * @returns {Promise<void>}
   */
  pipeTo(
    destination: WritableStream<R>,
    options: Partial<PipeOptions> | undefined = undefined,
  ): Promise<void> {
    try {
      webidl.assertBranded(this, ReadableStreamPrototype);
      const prefix = "Failed to execute 'pipeTo' on 'ReadableStream'";
      webidl.requiredArguments(arguments.length, 1, prefix);
      destination = webidl.converters.WritableStream(
        destination,
        prefix,
        "Argument 1",
      );
      options = webidl.converters.StreamPipeOptions(
        options,
        prefix,
        "Argument 2",
      ) as PipeOptions;
    } catch (err) {
      return PromiseReject(err);
    }
    const { preventClose, preventAbort, preventCancel, signal } =
      options as PipeOptions;
    if (isReadableStreamLocked(this)) {
      return PromiseReject(new TypeError("ReadableStream is already locked."));
    }
    if (isWritableStreamLocked(destination)) {
      return PromiseReject(
        new TypeError("destination WritableStream is already locked."),
      );
    }
    return readableStreamPipeTo(
      this,
      destination,
      preventClose,
      preventAbort,
      preventCancel,
      signal,
    );
  }

  /** @returns {[ReadableStream<R>, ReadableStream<R>]} */
  tee(): [ReadableStream<R>, ReadableStream<R>] {
    webidl.assertBranded(this, ReadableStreamPrototype);
    return readableStreamTee(this, false);
  }

  // TODO(lucacasonato): should be moved to webidl crate
  /**
   * @param {ReadableStreamIteratorOptions=} options
   * @returns {AsyncIterableIterator<R>}
   */
  values(
    options: ReadableStreamIteratorOptions | undefined = undefined,
  ): AsyncIterableIterator<R> {
    webidl.assertBranded(this, ReadableStreamPrototype);
    let preventCancel = false;
    if (options !== undefined) {
      const prefix = "Failed to execute 'values' on 'ReadableStream'";
      options = webidl.converters.ReadableStreamIteratorOptions(
        options,
        prefix,
        "Argument 1",
      ) as ReadableStreamIteratorOptions;
      preventCancel = options.preventCancel;
    }
    /** @type {AsyncIterableIterator<R>} */
    const iterator = ObjectCreate(
      readableStreamAsyncIteratorPrototype,
    ) as AsyncIterableIterator<R> & Record<symbol, unknown>;
    const reader = acquireReadableStreamDefaultReader(this);
    iterator[_reader] = reader;
    iterator[_preventCancel] = preventCancel;
    return iterator;
  }

  [_privateCustomInspect](
    inspect: (value: unknown, options?: unknown) => string,
    inspectOptions: unknown,
  ) {
    const isBranded = ObjectPrototypeIsPrototypeOf(
      ReadableStreamPrototype,
      this,
    );
    const view = {
      locked: isBranded ? this.locked : undefined,
      state: isBranded ? this[_state] : undefined,
      supportsBYOB: isBranded
        ? ObjectPrototypeIsPrototypeOf(
            ReadableByteStreamControllerPrototype,
            this[_controller],
          )
        : undefined,
    };
    ObjectDefineProperty(view, "constructor", {
      __proto__: null,
      value: { name: this.constructor?.name ?? "ReadableStream" },
    });
    return inspect(
      createFilteredInspectProxy({
        object: view,
        evaluate: true,
        keys: ["locked", "state", "supportsBYOB"],
      }),
      inspectOptions,
    );
  }
}

// TODO(lucacasonato): should be moved to webidl crate
ReadableStream.prototype[SymbolAsyncIterator] = ReadableStream.prototype.values;
ObjectDefineProperty(ReadableStream.prototype, SymbolAsyncIterator, {
  __proto__: null,
  writable: true,
  enumerable: false,
  configurable: true,
});

webidl.configureInterface(ReadableStream);
const ReadableStreamPrototype = ReadableStream.prototype;

function errorReadableStream(stream: ReadableStream, e: unknown) {
  readableStreamDefaultControllerError(
    stream[_controller] as ReadableStreamDefaultController,
    e,
  );
}

// A ReadRequest backed by a class instead of an object literal with closure
// methods: one allocation per read() rather than four.
/** @template R */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the default type argument is any, as in lib.dom: a bare `ReadableStream` has to accept streams of every chunk type, and these classes are invariant in it
class ReadableStreamDefaultReadRequest<R = any> {
  /** @type {Deferred<ReadableStreamReadResult<R>>} */
  #promise: Deferred<ReadableStreamReadResult<R>>;

  /** @param {Deferred<ReadableStreamReadResult<R>>} promise */
  constructor(promise: Deferred<ReadableStreamReadResult<R>>) {
    this.#promise = promise;
  }

  chunkSteps(chunk: R) {
    this.#promise.resolve({ value: chunk, done: false });
  }

  closeSteps() {
    this.#promise.resolve({ value: undefined, done: true });
  }

  errorSteps(e: unknown) {
    this.#promise.reject(e);
  }
}

/** @template R */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the default type argument is any, as in lib.dom: a bare `ReadableStream` has to accept streams of every chunk type, and these classes are invariant in it
class ReadableStreamDefaultReader<R = any> {
  declare [_brand]: typeof _brand;
  declare [_iteratorNext]: Promise<unknown> | null;
  declare [_iteratorFinished]: boolean;
  /** @type {Deferred<void>} */
  [_closedPromise]!: Deferred<void>;
  /** @type {ReadableStream<R> | undefined} */
  [_stream]!: ReadableStream | undefined;
  /** @type {ReadRequest[]} */
  [_readRequests]!: Queue<ReadRequest>;

  /** @param {ReadableStream<R>} stream */
  constructor(stream: ReadableStream | typeof _brand) {
    if (stream === _brand) {
      this[_brand] = _brand;
      return;
    }
    const prefix = "Failed to construct 'ReadableStreamDefaultReader'";
    webidl.requiredArguments(arguments.length, 1, prefix);
    stream = webidl.converters.ReadableStream(
      stream,
      prefix,
      "Argument 1",
    ) as ReadableStream;
    this[_brand] = _brand;
    setUpReadableStreamDefaultReader(this, stream);
  }

  /** @returns {Promise<ReadableStreamReadResult<R>>} */
  read(): Promise<ReadableStreamReadResult<R>> {
    try {
      webidl.assertBranded(this, ReadableStreamDefaultReaderPrototype);
    } catch (err) {
      return PromiseReject(err);
    }
    const stream = this[_stream];
    if (stream === undefined) {
      return PromiseReject(new TypeError("Reader has no associated stream."));
    }
    // Sync fast path: stream is readable, controller is the default (not
    // byte) variant, and there's already a chunk queued. Skips allocating a
    // Deferred, a ReadRequest object literal, three closures, and avoids
    // the chunkSteps indirection.
    if (stream[_state] === "readable") {
      const controller = stream[_controller] as ReadableStreamDefaultController;
      if (
        controller[_pendingPullIntos] === undefined &&
        controller[_queue].size !== 0
      ) {
        stream[_disturbed] = true;
        const chunk = dequeueValue(controller);
        if (controller[_closeRequested] && controller[_queue].size === 0) {
          readableStreamDefaultControllerClearAlgorithms(controller);
          readableStreamClose(stream);
        } else {
          readableStreamDefaultControllerCallPullIfNeeded(controller);
        }
        return PromiseResolve({ value: chunk, done: false });
      }
    }
    /** @type {Deferred<ReadableStreamReadResult<R>>} */
    const promise: Deferred<ReadableStreamReadResult<R>> = new Deferred();
    readableStreamDefaultReaderRead(
      this,
      new ReadableStreamDefaultReadRequest(promise),
    );
    return promise.promise;
  }

  /** @returns {void} */
  releaseLock(): void {
    webidl.assertBranded(this, ReadableStreamDefaultReaderPrototype);
    if (this[_stream] === undefined) {
      return;
    }
    readableStreamDefaultReaderRelease(this);
  }

  get closed() {
    try {
      webidl.assertBranded(this, ReadableStreamDefaultReaderPrototype);
    } catch (err) {
      return PromiseReject(err);
    }
    return this[_closedPromise].promise;
  }

  /**
   * @param {any} reason
   * @returns {Promise<void>}
   */
  cancel(reason: unknown = undefined): Promise<void> {
    try {
      webidl.assertBranded(this, ReadableStreamDefaultReaderPrototype);
      if (reason !== undefined) {
        reason = webidl.converters.any(reason);
      }
    } catch (err) {
      return PromiseReject(err);
    }

    if (this[_stream] === undefined) {
      return PromiseReject(new TypeError("Reader has no associated stream."));
    }
    return readableStreamReaderGenericCancel(this, reason);
  }

  [_privateCustomInspect](
    inspect: (value: unknown, options?: unknown) => string,
    inspectOptions: unknown,
  ) {
    return inspect(
      createFilteredInspectProxy({
        object: this,
        evaluate: ObjectPrototypeIsPrototypeOf(
          ReadableStreamDefaultReaderPrototype,
          this,
        ),
        keys: ["closed"],
      }),
      inspectOptions,
    );
  }
}

webidl.configureInterface(ReadableStreamDefaultReader);
const ReadableStreamDefaultReaderPrototype =
  ReadableStreamDefaultReader.prototype;

// See ReadableStreamDefaultReadRequest: one allocation per read(view)
// rather than four.
class ReadableStreamBYOBReadIntoRequest {
  /** @type {Deferred<ReadableStreamBYOBReadResult>} */
  #promise: Deferred<ReadableStreamBYOBReadResult>;

  /** @param {Deferred<ReadableStreamBYOBReadResult>} promise */
  constructor(promise: Deferred<ReadableStreamBYOBReadResult>) {
    this.#promise = promise;
  }

  chunkSteps(chunk: ArrayBufferView) {
    this.#promise.resolve({ value: chunk, done: false });
  }

  closeSteps(chunk: ArrayBufferView) {
    this.#promise.resolve({ value: chunk, done: true });
  }

  errorSteps(e: unknown) {
    this.#promise.reject(e);
  }
}

/** @template R */
class ReadableStreamBYOBReader {
  declare [_brand]: typeof _brand;
  /** @type {Deferred<void>} */
  [_closedPromise]!: Deferred<void>;
  /** @type {ReadableStream<R> | undefined} */
  [_stream]!: ReadableStream | undefined;
  /** @type {ReadIntoRequest[]} */
  [_readIntoRequests]!: Queue<ReadIntoRequest>;

  /** @param {ReadableStream<R>} stream */
  constructor(stream: ReadableStream | typeof _brand) {
    if (stream === _brand) {
      this[_brand] = _brand;
      return;
    }
    const prefix = "Failed to construct 'ReadableStreamBYOBReader'";
    webidl.requiredArguments(arguments.length, 1, prefix);
    stream = webidl.converters.ReadableStream(
      stream,
      prefix,
      "Argument 1",
    ) as ReadableStream;
    this[_brand] = _brand;
    setUpReadableStreamBYOBReader(this, stream);
  }

  /**
   * @param {ArrayBufferView} view
   * @param {ReadableStreamBYOBReaderReadOptions} options
   *  @returns {Promise<ReadableStreamBYOBReadResult>}
   */
  read(
    view: ArrayBufferView,
    options: ReadableStreamBYOBReaderReadOptions | undefined = undefined,
  ): Promise<ReadableStreamBYOBReadResult> {
    try {
      webidl.assertBranded(this, ReadableStreamBYOBReaderPrototype);
      const prefix = "Failed to execute 'read' on 'ReadableStreamBYOBReader'";
      view = webidl.converters.ArrayBufferView(view, prefix, "Argument 1");
      options = webidl.converters.ReadableStreamBYOBReaderReadOptions(
        options,
        prefix,
        "Argument 2",
      ) as ReadableStreamBYOBReaderReadOptions;
    } catch (err) {
      return PromiseReject(err);
    }

    let buffer, byteLength;
    if (isTypedArray(view)) {
      buffer = TypedArrayPrototypeGetBuffer(view as Uint8Array);
      byteLength = TypedArrayPrototypeGetByteLength(view as Uint8Array);
    } else {
      buffer = DataViewPrototypeGetBuffer(view as DataView);
      byteLength = DataViewPrototypeGetByteLength(view as DataView);
    }
    if (byteLength === 0) {
      return PromiseReject(new TypeError("view must have non-zero byteLength"));
    }

    if (getArrayBufferByteLength(buffer) === 0) {
      if (isDetachedBuffer(buffer)) {
        return PromiseReject(new TypeError("view's buffer has been detached"));
      }

      return PromiseReject(
        new TypeError("view's buffer must have non-zero byteLength"),
      );
    }

    if (options.min === 0) {
      return PromiseReject(new TypeError("options.min must be non-zero"));
    }
    if (isTypedArray(view)) {
      if (options.min > TypedArrayPrototypeGetLength(view as Uint8Array)) {
        return PromiseReject(
          new RangeError("options.min must be smaller or equal to view's size"),
        );
      }
    } else {
      if (options.min > DataViewPrototypeGetByteLength(view as DataView)) {
        return PromiseReject(
          new RangeError("options.min must be smaller or equal to view's size"),
        );
      }
    }

    if (this[_stream] === undefined) {
      return PromiseReject(new TypeError("Reader has no associated stream."));
    }
    /** @type {Deferred<ReadableStreamBYOBReadResult>} */
    const promise: Deferred<ReadableStreamBYOBReadResult> = new Deferred();
    readableStreamBYOBReaderRead(
      this,
      view,
      options.min,
      new ReadableStreamBYOBReadIntoRequest(promise),
    );
    return promise.promise;
  }

  /** @returns {void} */
  releaseLock(): void {
    webidl.assertBranded(this, ReadableStreamBYOBReaderPrototype);
    if (this[_stream] === undefined) {
      return;
    }
    readableStreamBYOBReaderRelease(this);
  }

  get closed() {
    try {
      webidl.assertBranded(this, ReadableStreamBYOBReaderPrototype);
    } catch (err) {
      return PromiseReject(err);
    }
    return this[_closedPromise].promise;
  }

  /**
   * @param {any} reason
   * @returns {Promise<void>}
   */
  cancel(reason: unknown = undefined): Promise<void> {
    try {
      webidl.assertBranded(this, ReadableStreamBYOBReaderPrototype);
      if (reason !== undefined) {
        reason = webidl.converters.any(reason);
      }
    } catch (err) {
      return PromiseReject(err);
    }

    if (this[_stream] === undefined) {
      return PromiseReject(new TypeError("Reader has no associated stream."));
    }
    return readableStreamReaderGenericCancel(this, reason);
  }

  [_privateCustomInspect](
    inspect: (value: unknown, options?: unknown) => string,
    inspectOptions: unknown,
  ) {
    return inspect(
      createFilteredInspectProxy({
        object: this,
        evaluate: ObjectPrototypeIsPrototypeOf(
          ReadableStreamBYOBReaderPrototype,
          this,
        ),
        keys: ["closed"],
      }),
      inspectOptions,
    );
  }
}

webidl.configureInterface(ReadableStreamBYOBReader);
const ReadableStreamBYOBReaderPrototype = ReadableStreamBYOBReader.prototype;

class ReadableStreamBYOBRequest {
  declare [_brand]: typeof _brand;
  /** @type {ReadableByteStreamController} */
  [_controller]!: ReadableByteStreamController;
  /** @type {Uint8Array<ArrayBuffer> | null} */
  [_view]!: Uint8Array | null;

  /** @returns {Uint8Array<ArrayBuffer> | null} */
  get view(): Uint8Array | null {
    webidl.assertBranded(this, ReadableStreamBYOBRequestPrototype);
    return this[_view];
  }

  constructor(brand: unknown = undefined) {
    if (brand !== _brand) {
      webidl.illegalConstructor();
    }
    this[_brand] = _brand;
  }

  respond(bytesWritten: number) {
    webidl.assertBranded(this, ReadableStreamBYOBRequestPrototype);
    const prefix = "Failed to execute 'respond' on 'ReadableStreamBYOBRequest'";
    webidl.requiredArguments(arguments.length, 1, prefix);
    bytesWritten = webidl.converters["unsigned long long"](
      bytesWritten,
      prefix,
      "Argument 1",
      {
        enforceRange: true,
      },
    );

    if (this[_controller] === undefined) {
      throw new TypeError("This BYOB request has been invalidated");
    }

    let buffer, byteLength;
    const view = this[_view] as ArrayBufferView;
    if (isTypedArray(view)) {
      buffer = TypedArrayPrototypeGetBuffer(view as Uint8Array);
      byteLength = TypedArrayPrototypeGetByteLength(view as Uint8Array);
    } else {
      buffer = DataViewPrototypeGetBuffer(view as DataView);
      byteLength = DataViewPrototypeGetByteLength(view as DataView);
    }
    if (isDetachedBuffer(buffer)) {
      throw new TypeError(
        "The BYOB request's buffer has been detached and so cannot be used as a response",
      );
    }
    assert(byteLength > 0);
    assert(getArrayBufferByteLength(buffer) > 0);
    readableByteStreamControllerRespond(
      this[_controller] as ReadableByteStreamController,
      bytesWritten,
    );
  }

  respondWithNewView(view: ArrayBufferView) {
    webidl.assertBranded(this, ReadableStreamBYOBRequestPrototype);
    const prefix =
      "Failed to execute 'respondWithNewView' on 'ReadableStreamBYOBRequest'";
    webidl.requiredArguments(arguments.length, 1, prefix);
    view = webidl.converters.ArrayBufferView(view, prefix, "Argument 1");

    if (this[_controller] === undefined) {
      throw new TypeError("This BYOB request has been invalidated");
    }

    let buffer;
    if (isTypedArray(view)) {
      buffer = TypedArrayPrototypeGetBuffer(view as Uint8Array);
    } else {
      buffer = DataViewPrototypeGetBuffer(view as DataView);
    }
    if (isDetachedBuffer(buffer)) {
      throw new TypeError(
        "The given view's buffer has been detached and so cannot be used as a response",
      );
    }
    readableByteStreamControllerRespondWithNewView(
      this[_controller] as ReadableByteStreamController,
      view,
    );
  }
}

webidl.configureInterface(ReadableStreamBYOBRequest);
const ReadableStreamBYOBRequestPrototype = ReadableStreamBYOBRequest.prototype;

class ReadableByteStreamController {
  declare [_brand]: typeof _brand;
  /** @type {number | undefined} */
  [_autoAllocateChunkSize]!: number | undefined;
  /** @type {ReadableStreamBYOBRequest | null} */
  [_byobRequest]!: ReadableStreamBYOBRequest | null;
  /** @type {(reason: unknown) => Promise<void>} */
  [_cancelAlgorithm]!: (reason: unknown, controller: this) => Promise<void>;
  /** @type {boolean} */
  [_closeRequested]!: boolean;
  /** @type {(() => void) | undefined} */
  [_onPullFulfilled]!: (() => void) | undefined;
  /** @type {((e: unknown) => void) | undefined} */
  [_onPullRejected]!: ((e: unknown) => void) | undefined;
  /** @type {boolean} */
  [_pullAgain]!: boolean;
  /** @type {(controller: this) => Promise<void> | undefined} */
  [_pullAlgorithm]!: (controller: this) => Promise<void> | undefined;
  /** @type {boolean} */
  [_pulling]!: boolean;
  /** @type {PullIntoDescriptor[]} */
  [_pendingPullIntos]!: Queue<PullIntoDescriptor>;
  /** @type {UnderlyingSource | undefined} */
  [_underlyingSource]!: UnderlyingSource | undefined;
  /** @type {UnderlyingSource | undefined} */
  [_underlyingSourceDict]!: UnderlyingSource | undefined;
  /** @type {ReadableByteStreamQueueEntry[]} */
  [_queue]!: Queue<ReadableByteStreamQueueEntry>;
  /** @type {number} */
  [_queueTotalSize]!: number;
  /** @type {boolean} */
  [_started]!: boolean;
  /** @type {number} */
  [_strategyHWM]!: number;
  /** @type {ReadableStream<ArrayBuffer>} */
  [_stream]!: ReadableStream<ArrayBufferView>;

  constructor(brand: unknown = undefined) {
    if (brand !== _brand) {
      webidl.illegalConstructor();
    }
    this[_brand] = _brand;
  }

  /** @returns {ReadableStreamBYOBRequest | null} */
  get byobRequest(): ReadableStreamBYOBRequest | null {
    webidl.assertBranded(this, ReadableByteStreamControllerPrototype);
    return readableByteStreamControllerGetBYOBRequest(this);
  }

  /** @returns {number | null} */
  get desiredSize(): number | null {
    webidl.assertBranded(this, ReadableByteStreamControllerPrototype);
    return readableByteStreamControllerGetDesiredSize(this);
  }

  /** @returns {void} */
  close(): void {
    webidl.assertBranded(this, ReadableByteStreamControllerPrototype);
    if (this[_closeRequested] === true) {
      throw new TypeError("Closed already requested.");
    }
    if (this[_stream][_state] !== "readable") {
      throw new TypeError(
        "ReadableByteStreamController's stream is not in a readable state",
      );
    }
    readableByteStreamControllerClose(this);
  }

  /**
   * @param {ArrayBufferView} chunk
   * @returns {void}
   */
  enqueue(chunk: ArrayBufferView): void {
    webidl.assertBranded(this, ReadableByteStreamControllerPrototype);
    const prefix =
      "Failed to execute 'enqueue' on 'ReadableByteStreamController'";
    webidl.requiredArguments(arguments.length, 1, prefix);
    const arg1 = "Argument 1";
    chunk = webidl.converters.ArrayBufferView(chunk, prefix, arg1);
    let buffer, byteLength;
    if (isTypedArray(chunk)) {
      buffer = TypedArrayPrototypeGetBuffer(chunk as Uint8Array);
      byteLength = TypedArrayPrototypeGetByteLength(chunk as Uint8Array);
    } else {
      buffer = DataViewPrototypeGetBuffer(chunk as DataView);
      byteLength = DataViewPrototypeGetByteLength(chunk as DataView);
    }
    if (byteLength === 0) {
      throw webidl.makeException(
        TypeError,
        "Length must be non-zero",
        prefix,
        arg1,
      );
    }
    if (getArrayBufferByteLength(buffer) === 0) {
      throw webidl.makeException(
        TypeError,
        "Buffer length must be non-zero",
        prefix,
        arg1,
      );
    }
    if (this[_closeRequested] === true) {
      throw new TypeError(
        "Cannot enqueue chunk after a close has been requested",
      );
    }
    if (this[_stream][_state] !== "readable") {
      throw new TypeError(
        "Cannot enqueue chunk when underlying stream is not readable",
      );
    }
    return readableByteStreamControllerEnqueue(this, chunk);
  }

  /**
   * @param {any=} e
   * @returns {void}
   */
  error(e: unknown = undefined): void {
    webidl.assertBranded(this, ReadableByteStreamControllerPrototype);
    if (e !== undefined) {
      e = webidl.converters.any(e);
    }
    readableByteStreamControllerError(this, e);
  }

  [_privateCustomInspect](
    inspect: (value: unknown, options?: unknown) => string,
    inspectOptions: unknown,
  ) {
    return inspect(
      createFilteredInspectProxy({
        object: this,
        evaluate: ObjectPrototypeIsPrototypeOf(
          ReadableByteStreamControllerPrototype,
          this,
        ),
        keys: ["desiredSize"],
      }),
      inspectOptions,
    );
  }

  /**
   * @param {any} reason
   * @returns {Promise<void>}
   */
  [_cancelSteps](reason: unknown): Promise<void> {
    readableByteStreamControllerClearPendingPullIntos(this);
    resetQueue(this);
    const result = this[_cancelAlgorithm](reason, this);
    readableByteStreamControllerClearAlgorithms(this);
    return result;
  }

  /**
   * @param {ReadRequest<ArrayBuffer>} readRequest
   * @returns {void}
   */
  [_pullSteps](readRequest: ReadRequest<ArrayBufferView>): void {
    /** @type {ReadableStream<ArrayBuffer>} */
    const stream = this[_stream];
    assert(readableStreamHasDefaultReader(stream));
    if (this[_queueTotalSize] > 0) {
      assert(readableStreamGetNumReadRequests(stream) === 0);
      readableByteStreamControllerFillReadRequestFromQueue(this, readRequest);
      return;
    }
    const autoAllocateChunkSize = this[_autoAllocateChunkSize];
    if (autoAllocateChunkSize !== undefined) {
      let buffer;
      try {
        buffer = new ArrayBuffer(autoAllocateChunkSize);
      } catch (e) {
        readRequest.errorSteps(e);
        return;
      }
      /** @type {PullIntoDescriptor} */
      const pullIntoDescriptor: PullIntoDescriptor = {
        buffer,
        bufferByteLength: autoAllocateChunkSize,
        byteOffset: 0,
        byteLength: autoAllocateChunkSize,
        bytesFilled: 0,
        elementSize: 1,
        minimumFill: 1,
        viewConstructor: Uint8Array,
        readerType: "default",
      };
      this[_pendingPullIntos].enqueue(pullIntoDescriptor);
    }
    readableStreamAddReadRequest(stream, readRequest);
    readableByteStreamControllerCallPullIfNeeded(this);
  }

  [_releaseSteps]() {
    if (this[_pendingPullIntos].size !== 0) {
      /** @type {PullIntoDescriptor} */
      const firstPendingPullInto: PullIntoDescriptor =
        this[_pendingPullIntos].peek()!;
      firstPendingPullInto.readerType = "none";
      const newQueue = new Queue<PullIntoDescriptor>();
      newQueue.enqueue(firstPendingPullInto);
      this[_pendingPullIntos] = newQueue;
    }
  }
}

webidl.configureInterface(ReadableByteStreamController);
const ReadableByteStreamControllerPrototype =
  ReadableByteStreamController.prototype;

/** @template R */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the default type argument is any, as in lib.dom: a bare `ReadableStream` has to accept streams of every chunk type, and these classes are invariant in it
class ReadableStreamDefaultController<R = any> {
  declare [_brand]: typeof _brand;
  /** @type {(reason: unknown) => Promise<void>} */
  [_cancelAlgorithm]!: (reason: unknown, controller: this) => Promise<void>;
  /** @type {boolean} */
  [_closeRequested]!: boolean;
  /** @type {(() => void) | undefined} */
  [_onPullFulfilled]!: (() => void) | undefined;
  /** @type {((e: unknown) => void) | undefined} */
  [_onPullRejected]!: ((e: unknown) => void) | undefined;
  /** @type {boolean} */
  [_pullAgain]!: boolean;
  /** @type {(controller: this) => Promise<void> | undefined} */
  [_pullAlgorithm]!: (controller: this) => Promise<void> | undefined;
  /** @type {boolean} */
  [_pulling]!: boolean;
  /** @type {Queue<R>} */
  [_queue]!: Queue<R>;
  /** @type {UnderlyingSource | undefined} */
  [_underlyingSource]!: UnderlyingSource | undefined;
  /** @type {UnderlyingSource | undefined} */
  [_underlyingSourceDict]!: UnderlyingSource | undefined;
  /** @type {number} */
  [_queueTotalSize]!: number;
  /** @type {boolean} */
  [_started]!: boolean;
  /** @type {number} */
  [_strategyHWM]!: number;
  /** @type {(chunk: R) => number} */
  [_strategySizeAlgorithm]!: (chunk: R) => number;
  /** @type {ReadableStream<R>} */
  [_stream]!: ReadableStream<R>;

  constructor(brand: unknown = undefined) {
    if (brand !== _brand) {
      webidl.illegalConstructor();
    }
    this[_brand] = _brand;
  }

  /** @returns {number | null} */
  get desiredSize(): number | null {
    webidl.assertBranded(this, ReadableStreamDefaultControllerPrototype);
    return readableStreamDefaultControllerGetDesiredSize(this);
  }

  /** @returns {void} */
  close(): void {
    webidl.assertBranded(this, ReadableStreamDefaultControllerPrototype);
    if (readableStreamDefaultControllerCanCloseOrEnqueue(this) === false) {
      throw new TypeError("The stream controller cannot close or enqueue");
    }
    readableStreamDefaultControllerClose(this);
  }

  /**
   * @param {R} chunk
   * @returns {void}
   */
  enqueue(chunk: R | undefined = undefined): void {
    webidl.assertBranded(this, ReadableStreamDefaultControllerPrototype);
    if (chunk !== undefined) {
      chunk = webidl.converters.any(chunk) as R;
    }
    if (readableStreamDefaultControllerCanCloseOrEnqueue(this) === false) {
      throw new TypeError("The stream controller cannot close or enqueue");
    }
    readableStreamDefaultControllerEnqueue(this, chunk as R);
  }

  /**
   * @param {any=} e
   * @returns {void}
   */
  error(e: unknown = undefined): void {
    webidl.assertBranded(this, ReadableStreamDefaultControllerPrototype);
    if (e !== undefined) {
      e = webidl.converters.any(e);
    }
    readableStreamDefaultControllerError(this, e);
  }

  [_privateCustomInspect](
    inspect: (value: unknown, options?: unknown) => string,
    inspectOptions: unknown,
  ) {
    return inspect(
      createFilteredInspectProxy({
        object: this,
        evaluate: ObjectPrototypeIsPrototypeOf(
          ReadableStreamDefaultControllerPrototype,
          this,
        ),
        keys: ["desiredSize"],
      }),
      inspectOptions,
    );
  }

  /**
   * @param {any} reason
   * @returns {Promise<void>}
   */
  [_cancelSteps](reason: unknown): Promise<void> {
    resetQueue(this);
    const result = this[_cancelAlgorithm](reason, this);
    readableStreamDefaultControllerClearAlgorithms(this);
    return result;
  }

  /**
   * @param {ReadRequest<R>} readRequest
   * @returns {void}
   */
  [_pullSteps](readRequest: ReadRequest<R>): void {
    const stream = this[_stream];
    if (this[_queue].size) {
      const chunk = dequeueValue(this);
      if (this[_closeRequested] && this[_queue].size === 0) {
        readableStreamDefaultControllerClearAlgorithms(this);
        readableStreamClose(stream);
      } else {
        readableStreamDefaultControllerCallPullIfNeeded(this);
      }
      readRequest.chunkSteps(chunk);
    } else {
      readableStreamAddReadRequest(stream, readRequest);
      readableStreamDefaultControllerCallPullIfNeeded(this);
    }
  }

  [_releaseSteps]() {
    return;
  }
}

webidl.configureInterface(ReadableStreamDefaultController);
const ReadableStreamDefaultControllerPrototype =
  ReadableStreamDefaultController.prototype;

/**
 * @template I
 * @template O
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the default type argument is any, as in lib.dom: a bare `ReadableStream` has to accept streams of every chunk type, and these classes are invariant in it
class TransformStream<I = any, O = any> {
  declare [_brand]: typeof _brand;
  /** @type {boolean} */
  [_backpressure]!: boolean;
  /** @type {Deferred<void>} */
  [_backpressureChangePromise]!: Deferred<void> | LazyDeferred<void>;
  /** @type {TransformStreamDefaultController<O>} */
  [_controller]!: TransformStreamDefaultController<O>;
  /** @type {boolean} */
  [_detached]!: boolean;
  /** @type {ReadableStream<O>} */
  [_readable]!: ReadableStream<O>;
  /** @type {WritableStream<I>} */
  [_writable]!: WritableStream<I>;
  declare [_controllerErrorFunction]: ((error: unknown) => void) | undefined;

  [core.hostObjectBrand] = "TransformStream";

  /**
   * @param {Transformer<I, O>} transformer
   * @param {QueuingStrategy<I>} writableStrategy
   * @param {QueuingStrategy<O>} readableStrategy
   */
  constructor(
    rawTransformer: unknown = undefined,
    rawWritableStrategy: unknown = undefined,
    rawReadableStrategy: unknown = undefined,
  ) {
    if (rawTransformer === _brand) {
      this[_brand] = _brand;
      return;
    }
    const prefix = "Failed to construct 'TransformStream'";
    let transformer = rawTransformer as Transformer<I, O> | null | undefined;
    if (transformer !== undefined) {
      transformer = webidl.converters.object(
        transformer,
        prefix,
        "Argument 1",
      ) as Transformer<I, O>;
    }
    const writableStrategy: QueuingStrategy<I> =
      webidl.converters.QueuingStrategy(
        rawWritableStrategy,
        prefix,
        "Argument 2",
      );
    const readableStrategy: QueuingStrategy<O> =
      webidl.converters.QueuingStrategy(
        rawReadableStrategy,
        prefix,
        "Argument 3",
      );
    this[_brand] = _brand;
    if (transformer === undefined) {
      transformer = null;
    }
    const transformerDict = webidl.converters.Transformer(
      transformer,
      prefix,
      "transformer",
    );
    if (transformerDict.readableType !== undefined) {
      const err: RangeError & { code?: string } = new RangeError(
        `${prefix}: readableType transformers not supported`,
      );
      err.code = "ERR_INVALID_ARG_VALUE";
      throw err;
    }
    if (transformerDict.writableType !== undefined) {
      const err: RangeError & { code?: string } = new RangeError(
        `${prefix}: writableType transformers not supported`,
      );
      err.code = "ERR_INVALID_ARG_VALUE";
      throw err;
    }
    const readableHighWaterMark = extractHighWaterMark(readableStrategy, 0);
    const readableSizeAlgorithm = extractSizeAlgorithm(readableStrategy);
    const writableHighWaterMark = extractHighWaterMark(writableStrategy, 1);
    const writableSizeAlgorithm = extractSizeAlgorithm(writableStrategy);
    /** @type {Deferred<void>} */
    const startPromise: Deferred<void> = new Deferred();
    initializeTransformStream(
      this,
      startPromise,
      writableHighWaterMark,
      writableSizeAlgorithm,
      readableHighWaterMark,
      readableSizeAlgorithm,
    );
    setUpTransformStreamDefaultControllerFromTransformer(
      this,
      transformer as Transformer<I, O>,
      transformerDict,
    );
    if (transformerDict.start) {
      startPromise.resolve(
        webidl.invokeCallbackFunction(
          transformerDict.start!,
          [this[_controller]],
          transformer,
          webidl.converters.any,
          "Failed to execute 'start' on 'TransformStreamDefaultController'",
        ) as PromiseLike<void>,
      );
    } else {
      startPromise.resolve(undefined);
    }
  }

  /** @returns {ReadableStream<O>} */
  get readable(): ReadableStream<O> {
    webidl.assertBranded(this, TransformStreamPrototype);
    return this[_readable];
  }

  /** @returns {WritableStream<I>} */
  get writable(): WritableStream<I> {
    webidl.assertBranded(this, TransformStreamPrototype);
    return this[_writable];
  }

  [_privateCustomInspect](
    inspect: (value: unknown, options?: unknown) => string,
    inspectOptions: unknown,
  ) {
    return inspect(
      createFilteredInspectProxy({
        object: this,
        evaluate: ObjectPrototypeIsPrototypeOf(TransformStreamPrototype, this),
        keys: ["readable", "writable"],
      }),
      inspectOptions,
    );
  }
}

webidl.configureInterface(TransformStream);
const TransformStreamPrototype = TransformStream.prototype;

/** @template O */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the default type argument is any, as in lib.dom: a bare `ReadableStream` has to accept streams of every chunk type, and these classes are invariant in it
class TransformStreamDefaultController<O = any> {
  declare [_brand]: typeof _brand;
  declare [_isIdentityTransform]: boolean;
  /** @type {(reason: unknown) => Promise<void>} */
  [_cancelAlgorithm]!: (reason: unknown) => Promise<void>;
  /** @type {Promise<void> | undefined} */
  [_finishPromise]!: Deferred<void> | undefined;
  /** @type {(controller: this) => Promise<void>} */
  [_flushAlgorithm]!: (controller: this) => Promise<void>;
  /** @type {TransformStream<O>} */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the controller does not know the chunk type of the writable side, and TransformStream is invariant in it
  [_stream]!: TransformStream<any, O>;
  /** @type {(chunk: O, controller: this) => Promise<void>} */
  [_transformAlgorithm]!: (
    chunk: O,
    controller: this,
  ) => Promise<void> | undefined;

  constructor(brand: unknown = undefined) {
    if (brand !== _brand) {
      webidl.illegalConstructor();
    }
    this[_brand] = _brand;
  }

  /** @returns {number | null} */
  get desiredSize(): number | null {
    webidl.assertBranded(this, TransformStreamDefaultController.prototype);
    const readableController = this[_stream][_readable][_controller];
    return readableStreamDefaultControllerGetDesiredSize(
      readableController as ReadableStreamDefaultController<O>,
    );
  }

  /**
   * @param {O} chunk
   * @returns {void}
   */
  enqueue(chunk: O | undefined = undefined): void {
    webidl.assertBranded(this, TransformStreamDefaultController.prototype);
    if (chunk !== undefined) {
      chunk = webidl.converters.any(chunk) as O;
    }
    transformStreamDefaultControllerEnqueue(this, chunk as O);
  }

  /**
   * @param {any=} reason
   * @returns {void}
   */
  error(reason: unknown = undefined): void {
    webidl.assertBranded(this, TransformStreamDefaultController.prototype);
    if (reason !== undefined) {
      reason = webidl.converters.any(reason);
    }
    transformStreamDefaultControllerError(this, reason);
  }

  /** @returns {void} */
  terminate(): void {
    webidl.assertBranded(this, TransformStreamDefaultControllerPrototype);
    transformStreamDefaultControllerTerminate(this);
  }

  [_privateCustomInspect](
    inspect: (value: unknown, options?: unknown) => string,
    inspectOptions: unknown,
  ) {
    return inspect(
      createFilteredInspectProxy({
        object: this,
        evaluate: ObjectPrototypeIsPrototypeOf(
          TransformStreamDefaultControllerPrototype,
          this,
        ),
        keys: ["desiredSize"],
      }),
      inspectOptions,
    );
  }
}

webidl.configureInterface(TransformStreamDefaultController);
const TransformStreamDefaultControllerPrototype =
  TransformStreamDefaultController.prototype;

/** @template W */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the default type argument is any, as in lib.dom: a bare `ReadableStream` has to accept streams of every chunk type, and these classes are invariant in it
class WritableStream<W = any> {
  declare [_brand]: typeof _brand;
  /** @type {boolean} */
  [_backpressure]!: boolean;
  /** @type {Deferred<void> | undefined} */
  [_closeRequest]!: Deferred<void> | undefined;
  /** @type {WritableStreamDefaultController<W>} */
  [_controller]!: WritableStreamDefaultController<W>;
  /** @type {boolean} */
  [_detached]!: boolean;
  /** @type {Deferred<void> | undefined} */
  [_inFlightWriteRequest]!: Deferred<void> | undefined;
  /** @type {Deferred<void> | undefined} */
  [_inFlightCloseRequest]!: Deferred<void> | undefined;
  /** @type {PendingAbortRequest | undefined} */
  [_pendingAbortRequest]!: PendingAbortRequest | undefined;
  /** @type {"writable" | "closed" | "erroring" | "errored"} */
  [_state]!: "writable" | "closed" | "erroring" | "errored";
  /** @type {any} */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the stored error is any JS value that callers inspect (message, code) after checking the state
  [_storedError]!: any;
  /** @type {WritableStreamDefaultWriter<W>} */
  [_writer]!: WritableStreamDefaultWriter<W>;
  /** @type {Deferred<void>[]} */
  [_writeRequests]!: Queue<Deferred<void>>;

  [core.hostObjectBrand] = "WritableStream";

  /**
   * @param {UnderlyingSink<W>=} underlyingSink
   * @param {QueuingStrategy<W>=} strategy
   */
  constructor(
    rawUnderlyingSink: unknown = undefined,
    rawStrategy: unknown = undefined,
  ) {
    if (rawUnderlyingSink === _brand) {
      this[_brand] = _brand;
      return;
    }
    const prefix = "Failed to construct 'WritableStream'";
    let underlyingSink = rawUnderlyingSink as
      UnderlyingSink<W> | null | undefined;
    if (underlyingSink !== undefined) {
      underlyingSink = webidl.converters.object(
        underlyingSink,
        prefix,
        "Argument 1",
      ) as UnderlyingSink<W>;
    }
    const strategy: QueuingStrategy<W> =
      rawStrategy !== undefined
        ? webidl.converters.QueuingStrategy(rawStrategy, prefix, "Argument 2")
        : {};
    this[_brand] = _brand;
    if (underlyingSink === undefined) {
      underlyingSink = null;
    }
    const underlyingSinkDict = webidl.converters.UnderlyingSink(
      underlyingSink,
      prefix,
      "underlyingSink",
    );
    if (underlyingSinkDict.type != null) {
      throw new RangeError(
        `${prefix}: WritableStream does not support 'type' in the underlying sink`,
      );
    }
    initializeWritableStream(this);
    const sizeAlgorithm = extractSizeAlgorithm(strategy);
    const highWaterMark = extractHighWaterMark(strategy, 1);
    setUpWritableStreamDefaultControllerFromUnderlyingSink(
      this,
      underlyingSink as UnderlyingSink<W>,
      underlyingSinkDict,
      highWaterMark,
      sizeAlgorithm,
    );
  }

  /** @returns {boolean} */
  get locked(): boolean {
    webidl.assertBranded(this, WritableStreamPrototype);
    return isWritableStreamLocked(this);
  }

  /**
   * @param {any=} reason
   * @returns {Promise<void>}
   */
  abort(reason: unknown = undefined): Promise<void> {
    try {
      webidl.assertBranded(this, WritableStreamPrototype);
    } catch (err) {
      return PromiseReject(err);
    }
    if (reason !== undefined) {
      reason = webidl.converters.any(reason);
    }
    if (isWritableStreamLocked(this)) {
      return PromiseReject(
        new TypeError(
          "The writable stream is locked, therefore cannot be aborted.",
        ),
      );
    }
    return writableStreamAbort(this, reason);
  }

  /** @returns {Promise<void>} */
  close(): Promise<void> {
    try {
      webidl.assertBranded(this, WritableStreamPrototype);
    } catch (err) {
      return PromiseReject(err);
    }
    if (isWritableStreamLocked(this)) {
      return PromiseReject(
        new TypeError(
          "The writable stream is locked, therefore cannot be closed.",
        ),
      );
    }
    if (writableStreamCloseQueuedOrInFlight(this) === true) {
      return PromiseReject(
        new TypeError("The writable stream is already closing."),
      );
    }
    return writableStreamClose(this);
  }

  /** @returns {WritableStreamDefaultWriter<W>} */
  getWriter(): WritableStreamDefaultWriter<W> {
    webidl.assertBranded(this, WritableStreamPrototype);
    return acquireWritableStreamDefaultWriter(this);
  }

  [_privateCustomInspect](
    inspect: (value: unknown, options?: unknown) => string,
    inspectOptions: unknown,
  ) {
    return inspect(
      createFilteredInspectProxy({
        object: this,
        evaluate: ObjectPrototypeIsPrototypeOf(WritableStreamPrototype, this),
        keys: ["locked"],
      }),
      inspectOptions,
    );
  }
}

webidl.configureInterface(WritableStream);
const WritableStreamPrototype = WritableStream.prototype;

/** @template W */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the default type argument is any, as in lib.dom: a bare `ReadableStream` has to accept streams of every chunk type, and these classes are invariant in it
class WritableStreamDefaultWriter<W = any> {
  declare [_brand]: typeof _brand;
  /** @type {Deferred<void>} */
  [_closedPromise]!: Deferred<void>;

  /** @type {Deferred<void>} */
  [_readyPromise]!: Deferred<void>;

  /** @type {WritableStream<W>} */
  [_stream]!: WritableStream<W>;

  /**
   * @param {WritableStream<W>} stream
   */
  constructor(stream: WritableStream<W>) {
    const prefix = "Failed to construct 'WritableStreamDefaultWriter'";
    webidl.requiredArguments(arguments.length, 1, prefix);
    stream = webidl.converters.WritableStream(stream, prefix, "Argument 1");
    this[_brand] = _brand;
    setUpWritableStreamDefaultWriter(this, stream);
  }

  /** @returns {Promise<void>} */
  get closed(): Promise<void> {
    try {
      webidl.assertBranded(this, WritableStreamDefaultWriterPrototype);
    } catch (err) {
      return PromiseReject(err);
    }
    return this[_closedPromise].promise;
  }

  /** @returns {number} */
  get desiredSize(): number | null {
    webidl.assertBranded(this, WritableStreamDefaultWriterPrototype);
    if (this[_stream] === undefined) {
      throw new TypeError(
        "A writable stream is not associated with the writer",
      );
    }
    return writableStreamDefaultWriterGetDesiredSize(this);
  }

  /** @returns {Promise<void>} */
  get ready(): Promise<void> {
    try {
      webidl.assertBranded(this, WritableStreamDefaultWriterPrototype);
    } catch (err) {
      return PromiseReject(err);
    }
    return this[_readyPromise].promise;
  }

  /**
   * @param {any} reason
   * @returns {Promise<void>}
   */
  abort(reason: unknown = undefined): Promise<void> {
    try {
      webidl.assertBranded(this, WritableStreamDefaultWriterPrototype);
    } catch (err) {
      return PromiseReject(err);
    }
    if (reason !== undefined) {
      reason = webidl.converters.any(reason);
    }
    if (this[_stream] === undefined) {
      return PromiseReject(
        new TypeError("A writable stream is not associated with the writer."),
      );
    }
    return writableStreamDefaultWriterAbort(this, reason);
  }

  /** @returns {Promise<void>} */
  close(): Promise<void> {
    try {
      webidl.assertBranded(this, WritableStreamDefaultWriterPrototype);
    } catch (err) {
      return PromiseReject(err);
    }
    const stream = this[_stream];
    if (stream === undefined) {
      return PromiseReject(
        new TypeError("A writable stream is not associated with the writer."),
      );
    }
    if (writableStreamCloseQueuedOrInFlight(stream) === true) {
      return PromiseReject(
        new TypeError("The associated stream is already closing."),
      );
    }
    return writableStreamDefaultWriterClose(this);
  }

  /** @returns {void} */
  releaseLock(): void {
    webidl.assertBranded(this, WritableStreamDefaultWriterPrototype);
    const stream = this[_stream];
    if (stream === undefined) {
      return;
    }
    assert(stream[_writer] !== undefined);
    writableStreamDefaultWriterRelease(this);
  }

  /**
   * @param {W} chunk
   * @returns {Promise<void>}
   */
  write(chunk: W | undefined = undefined): Promise<void> {
    try {
      webidl.assertBranded(this, WritableStreamDefaultWriterPrototype);
      if (chunk !== undefined) {
        chunk = webidl.converters.any(chunk) as W;
      }
    } catch (err) {
      return PromiseReject(err);
    }
    if (this[_stream] === undefined) {
      return PromiseReject(
        new TypeError("A writable stream is not associate with the writer."),
      );
    }
    return writableStreamDefaultWriterWrite(this, chunk as W);
  }

  [_privateCustomInspect](
    inspect: (value: unknown, options?: unknown) => string,
    inspectOptions: unknown,
  ) {
    return inspect(
      createFilteredInspectProxy({
        object: this,
        evaluate: ObjectPrototypeIsPrototypeOf(
          WritableStreamDefaultWriterPrototype,
          this,
        ),
        keys: ["closed", "desiredSize", "ready"],
      }),
      inspectOptions,
    );
  }
}

webidl.configureInterface(WritableStreamDefaultWriter);
const WritableStreamDefaultWriterPrototype =
  WritableStreamDefaultWriter.prototype;

/** @template W */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the default type argument is any, as in lib.dom: a bare `ReadableStream` has to accept streams of every chunk type, and these classes are invariant in it
class WritableStreamDefaultController<W = any> {
  declare [_brand]: typeof _brand;
  /** @type {(reason?: unknown) => Promise<void>} */
  [_abortAlgorithm]!: (reason?: unknown) => Promise<void>;
  /** @type {() => Promise<void>} */
  [_closeAlgorithm]!: () => Promise<void>;
  /** @type {ValueWithSize<W | typeof _close>[]} */
  [_queue]!: Queue<W | typeof _close>;
  /** @type {number} */
  [_queueTotalSize]!: number;
  /** @type {boolean} */
  [_started]!: boolean;
  /** @type {number} */
  [_strategyHWM]!: number;
  /** @type {(chunk: W) => number} */
  [_strategySizeAlgorithm]!: (chunk: W) => number;
  /** @type {WritableStream<W>} */
  [_stream]!: WritableStream<W>;
  /** @type {(chunk: W, controller: this) => Promise<void>} */
  [_writeAlgorithm]!: (chunk: W, controller: this) => Promise<void>;
  /** @type {AbortSignal} */
  [_signal]!: AbortSignal;
  /** @type {(() => void) | undefined} */
  [_onSinkWriteFulfilled]!: (() => void) | undefined;
  /** @type {((reason: unknown) => void) | undefined} */
  [_onSinkWriteRejected]!: ((reason: unknown) => void) | undefined;

  get signal() {
    webidl.assertBranded(this, WritableStreamDefaultControllerPrototype);
    return this[_signal];
  }

  constructor(brand: unknown = undefined) {
    if (brand !== _brand) {
      webidl.illegalConstructor();
    }
    this[_brand] = _brand;
  }

  /**
   * @param {any=} e
   * @returns {void}
   */
  error(e: unknown = undefined): void {
    webidl.assertBranded(this, WritableStreamDefaultControllerPrototype);
    if (e !== undefined) {
      e = webidl.converters.any(e);
    }
    const state = this[_stream][_state];
    if (state !== "writable") {
      return;
    }
    writableStreamDefaultControllerError(this, e);
  }

  [_privateCustomInspect](
    inspect: (value: unknown, options?: unknown) => string,
    inspectOptions: unknown,
  ) {
    return inspect(
      createFilteredInspectProxy({
        object: this,
        evaluate: ObjectPrototypeIsPrototypeOf(
          WritableStreamDefaultControllerPrototype,
          this,
        ),
        keys: ["signal"],
      }),
      inspectOptions,
    );
  }

  /**
   * @param {any=} reason
   * @returns {Promise<void>}
   */
  [_abortSteps](reason?: unknown): Promise<void> {
    const result = this[_abortAlgorithm](reason);
    writableStreamDefaultControllerClearAlgorithms(this);
    return result;
  }

  [_errorSteps]() {
    resetQueue(this);
  }
}

webidl.configureInterface(WritableStreamDefaultController);
const WritableStreamDefaultControllerPrototype =
  WritableStreamDefaultController.prototype;

/**
 * @param {ReadableStream} stream
 */
function createProxy(stream: ReadableStream) {
  return stream.pipeThrough(new TransformStream());
}

// A message of a cross-realm transform (see packAndPostMessage), or a messageerror.
type CrossRealmEvent = Event & {
  data: { type: string; value: unknown };
  error: unknown;
};

function packAndPostMessage(port: MessagePort, type: string, value: unknown) {
  port.postMessage({ type, value, __proto__: null });
}

function crossRealmTransformSendError(port: MessagePort, error: unknown) {
  packAndPostMessage(port, "error", error);
}

function packAndPostMessageHandlingError(
  port: MessagePort,
  type: string,
  value: unknown,
) {
  try {
    packAndPostMessage(port, type, value);
  } catch (e) {
    crossRealmTransformSendError(port, e);
    throw e;
  }
}

/**
 * @param stream {ReadableStream<unknown>}
 * @param port {MessagePort}
 */
function setUpCrossRealmTransformReadable(
  stream: ReadableStream,
  port: MessagePort,
) {
  initializeReadableStream(stream);
  const controller = new ReadableStreamDefaultController(_brand);
  port.addEventListener("message", (event: Event) => {
    const message = event as CrossRealmEvent;
    if (message.data.type === "chunk") {
      readableStreamDefaultControllerEnqueue(controller, message.data.value);
    } else if (message.data.type === "close") {
      readableStreamDefaultControllerClose(controller);
      port.close();
    } else if (message.data.type === "error") {
      readableStreamDefaultControllerError(controller, message.data.value);
      port.close();
    }
  });
  port.addEventListener("messageerror", (event: Event) => {
    const message = event as CrossRealmEvent;
    crossRealmTransformSendError(port, message.error);
    readableStreamDefaultControllerError(controller, message.error);
    port.close();
  });
  port.start();
  const startAlgorithm = () => undefined;
  const pullAlgorithm = () => {
    packAndPostMessage(port, "pull", undefined);
    return PromiseResolve(undefined);
  };
  const cancelAlgorithm = (reason: unknown) => {
    try {
      packAndPostMessageHandlingError(port, "error", reason);
    } catch (e) {
      return PromiseReject(e);
    } finally {
      port.close();
    }
    return PromiseResolve(undefined);
  };
  const sizeAlgorithm = () => 1;
  setUpReadableStreamDefaultController(
    stream,
    controller,
    startAlgorithm,
    pullAlgorithm,
    cancelAlgorithm,
    0,
    sizeAlgorithm,
  );
}

/**
 * @param stream {WritableStream<unknown>}
 * @param port {MessagePort}
 */
function setUpCrossRealmTransformWritable(
  stream: WritableStream,
  port: MessagePort,
) {
  initializeWritableStream(stream);
  const controller = new WritableStreamDefaultController(_brand);
  let backpressurePromise:
    ReturnType<typeof PromiseWithResolvers<void>> | undefined =
    PromiseWithResolvers<void>();
  port.addEventListener("message", (event: Event) => {
    const message = event as CrossRealmEvent;
    if (message.data.type === "pull") {
      if (backpressurePromise) {
        backpressurePromise.resolve();
        backpressurePromise = undefined;
      }
    } else if (message.data.type === "error") {
      writableStreamDefaultControllerErrorIfNeeded(
        controller,
        message.data.value,
      );
      if (backpressurePromise) {
        backpressurePromise.resolve();
        backpressurePromise = undefined;
      }
      // The peer signalled it is done (e.g. the transferred readable was
      // cancelled while still open). Close this port too, mirroring the
      // readable side, so the transfer's internal MessagePort isn't leaked
      // (https://github.com/denoland/deno/issues/36015).
      port.close();
    }
  });
  port.addEventListener("messageerror", (event: Event) => {
    const message = event as CrossRealmEvent;
    crossRealmTransformSendError(port, message.error);
    writableStreamDefaultControllerErrorIfNeeded(controller, message.error);
    port.close();
  });
  port.start();
  const startAlgorithm = () => undefined;
  const writeAlgorithm = (chunk: unknown) => {
    if (!backpressurePromise) {
      backpressurePromise = PromiseWithResolvers();
      backpressurePromise.resolve();
    }
    return PromisePrototypeThen(backpressurePromise.promise, () => {
      backpressurePromise = PromiseWithResolvers();
      try {
        packAndPostMessageHandlingError(port, "chunk", chunk);
      } catch (e) {
        port.close();
        throw e;
      }
    }) as Promise<void>;
  };
  const closeAlgorithm = () => {
    packAndPostMessage(port, "close", undefined);
    port.close();
    return PromiseResolve(undefined);
  };
  const abortAlgorithm = (reason: unknown) => {
    try {
      packAndPostMessageHandlingError(port, "error", reason);
      return PromiseResolve(undefined);
    } catch (error) {
      return PromiseReject(error);
    } finally {
      port.close();
    }
  };
  const sizeAlgorithm = () => 1;
  setUpWritableStreamDefaultController(
    stream,
    controller,
    startAlgorithm,
    writeAlgorithm,
    closeAlgorithm,
    abortAlgorithm,
    1,
    sizeAlgorithm,
  );
}

/**
 * @param value {ReadableStream<unknown>}
 * @param port {MessagePort}
 */
function readableStreamTransferSteps(value: ReadableStream, port: MessagePort) {
  if (isReadableStreamLocked(value)) {
    throw new DOMException(
      "Cannot transfer a locked ReadableStream",
      "DataCloneError",
    );
  }
  const writable = new WritableStream(_brand);
  setUpCrossRealmTransformWritable(writable, port);
  const promise = readableStreamPipeTo(value, writable, false, false, false);
  setPromiseIsHandledToTrue(promise);
}

/**
 * @param port {MessagePort}
 * @returns {ReadableStream<unknown>}
 */
function readableStreamTransferReceivingSteps(
  port: MessagePort,
): ReadableStream<unknown> {
  const stream = new ReadableStream(_brand);
  setUpCrossRealmTransformReadable(stream, port);
  return stream;
}

/**
 * @param value {WritableStream<unknown>}
 * @param port {MessagePort}
 */
function writableStreamTransferSteps(value: WritableStream, port: MessagePort) {
  if (isWritableStreamLocked(value)) {
    throw new DOMException(
      "Cannot transfer a locked WritableStream",
      "DataCloneError",
    );
  }
  const readable = new ReadableStream(_brand);
  setUpCrossRealmTransformReadable(readable, port);
  const promise = readableStreamPipeTo(readable, value, false, false, false);
  setPromiseIsHandledToTrue(promise);
}

/**
 * @param port {MessagePort}
 * @returns {WritableStream<unknown>}
 */
function writableStreamTransferReceivingSteps(
  port: MessagePort,
): WritableStream<unknown> {
  const stream = new WritableStream(_brand);
  setUpCrossRealmTransformWritable(stream, port);
  return stream;
}

/**
 * @param value {TransformStream<unknown>}
 * @param portR {MessagePort}
 * @param portW {MessagePort}
 */
function transformStreamTransferSteps(
  value: TransformStream,
  portR: MessagePort,
  portW: MessagePort,
) {
  if (isReadableStreamLocked(value.readable)) {
    throw new DOMException(
      "Cannot transfer a locked ReadableStream",
      "DataCloneError",
    );
  }
  if (isWritableStreamLocked(value.writable)) {
    throw new DOMException(
      "Cannot transfer a locked WritableStream",
      "DataCloneError",
    );
  }
  readableStreamTransferSteps(value.readable, portR);
  writableStreamTransferSteps(value.writable, portW);
}

/**
 * @param portR {MessagePort}
 * @param portW {MessagePort}
 * @returns {TransformStream<unknown>}
 */
function transformStreamTransferReceivingSteps(
  portR: MessagePort,
  portW: MessagePort,
): TransformStream<unknown> {
  const stream = new TransformStream(_brand);
  stream[_readable] = new ReadableStream(_brand);
  setUpCrossRealmTransformReadable(stream[_readable], portR);
  stream[_writable] = new WritableStream(_brand);
  setUpCrossRealmTransformWritable(stream[_writable], portW);
  return stream;
}

core.registerTransferableResource(
  "ReadableStream",
  (value: ReadableStream) => {
    const { port1, port2 } = new MessageChannel();
    readableStreamTransferSteps(value, port1);
    return core.getTransferableResource("MessagePort").send(port2);
  },
  (rid: number) => {
    const port = core.getTransferableResource("MessagePort").receive(rid);
    return readableStreamTransferReceivingSteps(port);
  },
);

core.registerTransferableResource(
  "WritableStream",
  (value: WritableStream) => {
    const { port1, port2 } = new MessageChannel();
    writableStreamTransferSteps(value, port1);
    return core.getTransferableResource("MessagePort").send(port2);
  },
  (rid: number) => {
    const port = core.getTransferableResource("MessagePort").receive(rid);
    return writableStreamTransferReceivingSteps(port);
  },
);

core.registerTransferableResource(
  "TransformStream",
  (value: TransformStream) => {
    const { port1: portR1, port2: portR2 } = new MessageChannel();
    const { port1: portW1, port2: portW2 } = new MessageChannel();
    transformStreamTransferSteps(value, portR1, portW1);
    return [
      core.getTransferableResource("MessagePort").send(portR2),
      core.getTransferableResource("MessagePort").send(portW2),
    ];
  },
  (rids: number[]) => {
    const portR = core.getTransferableResource("MessagePort").receive(rids[0]);
    const portW = core.getTransferableResource("MessagePort").receive(rids[1]);
    return transformStreamTransferReceivingSteps(portR, portW);
  },
);

webidl.converters.ReadableStream = webidl.createInterfaceConverter(
  "ReadableStream",
  ReadableStream.prototype,
);
webidl.converters.WritableStream = webidl.createInterfaceConverter(
  "WritableStream",
  WritableStream.prototype,
);

webidl.converters.ReadableStreamType = webidl.createEnumConverter(
  "ReadableStreamType",
  ["bytes"],
);

webidl.converters.UnderlyingSource = webidl.createDictionaryConverter(
  "UnderlyingSource",
  [
    {
      key: "start",
      converter: webidl.converters.Function,
    },
    {
      key: "pull",
      converter: webidl.converters.Function,
    },
    {
      key: "cancel",
      converter: webidl.converters.Function,
    },
    {
      key: "type",
      converter: webidl.converters.ReadableStreamType,
    },
    {
      key: "autoAllocateChunkSize",
      converter: (V, prefix, context, opts) =>
        webidl.converters["unsigned long long"](V, prefix, context, {
          ...opts,
          enforceRange: true,
        }),
    },
  ],
);
webidl.converters.UnderlyingSink = webidl.createDictionaryConverter(
  "UnderlyingSink",
  [
    {
      key: "start",
      converter: webidl.converters.Function,
    },
    {
      key: "write",
      converter: webidl.converters.Function,
    },
    {
      key: "close",
      converter: webidl.converters.Function,
    },
    {
      key: "abort",
      converter: webidl.converters.Function,
    },
    {
      key: "type",
      converter: webidl.converters.any,
    },
  ],
);
webidl.converters.Transformer = webidl.createDictionaryConverter(
  "Transformer",
  [
    {
      key: "start",
      converter: webidl.converters.Function,
    },
    {
      key: "transform",
      converter: webidl.converters.Function,
    },
    {
      key: "flush",
      converter: webidl.converters.Function,
    },
    {
      key: "cancel",
      converter: webidl.converters.Function,
    },
    {
      key: "readableType",
      converter: webidl.converters.any,
    },
    {
      key: "writableType",
      converter: webidl.converters.any,
    },
  ],
);
webidl.converters.QueuingStrategy = webidl.createDictionaryConverter(
  "QueuingStrategy",
  [
    {
      key: "highWaterMark",
      converter: webidl.converters["unrestricted double"],
    },
    {
      key: "size",
      converter: webidl.converters.Function,
    },
  ],
);
webidl.converters.QueuingStrategyInit = webidl.createDictionaryConverter(
  "QueuingStrategyInit",
  [
    {
      key: "highWaterMark",
      converter: webidl.converters["unrestricted double"],
      required: true,
    },
  ],
);

webidl.converters.ReadableStreamIteratorOptions =
  webidl.createDictionaryConverter("ReadableStreamIteratorOptions", [
    {
      key: "preventCancel",
      defaultValue: false,
      converter: webidl.converters.boolean,
    },
  ]);

webidl.converters.ReadableStreamReaderMode = webidl.createEnumConverter(
  "ReadableStreamReaderMode",
  ["byob"],
);
webidl.converters.ReadableStreamGetReaderOptions =
  webidl.createDictionaryConverter("ReadableStreamGetReaderOptions", [
    {
      key: "mode",
      converter: webidl.converters.ReadableStreamReaderMode,
    },
  ]);

webidl.converters.ReadableStreamBYOBReaderReadOptions =
  webidl.createDictionaryConverter("ReadableStreamBYOBReaderReadOptions", [
    {
      key: "min",
      converter: (V, prefix, context, opts) =>
        webidl.converters["unsigned long long"](V, prefix, context, {
          ...opts,
          enforceRange: true,
        }),
      defaultValue: 1,
    },
  ]);

webidl.converters.ReadableWritablePair = webidl.createDictionaryConverter(
  "ReadableWritablePair",
  [
    {
      key: "readable",
      converter: webidl.converters.ReadableStream,
      required: true,
    },
    {
      key: "writable",
      converter: webidl.converters.WritableStream,
      required: true,
    },
  ],
);
webidl.converters.StreamPipeOptions = webidl.createDictionaryConverter(
  "StreamPipeOptions",
  [
    {
      key: "preventClose",
      defaultValue: false,
      converter: webidl.converters.boolean,
    },
    {
      key: "preventAbort",
      defaultValue: false,
      converter: webidl.converters.boolean,
    },
    {
      key: "preventCancel",
      defaultValue: false,
      converter: webidl.converters.boolean,
    },
    { key: "signal", converter: webidl.converters.AbortSignal },
  ],
);

webidl.converters["async_sequence<any>"] = webidl.createAsyncSequenceConverter(
  webidl.converters.any,
);

internals.resourceForReadableStream = resourceForReadableStream;
internals.readableStreamForRid = readableStreamForRid;
internals.writableStreamForRid = writableStreamForRid;

const kNodeWebStreamsState = SymbolFor("nodejs.webstreams.kState");
const kNodeWebStreamsType = SymbolFor("nodejs.webstreams.kType");
const kNodeMessagingTransfer = SymbolFor("nodejs.messaging.kTransfer");

function createReadableStreamStateView(stream: ReadableStream) {
  return {
    get disturbed() {
      return stream[_disturbed];
    },
    get reader() {
      return stream[_reader];
    },
    get state() {
      return stream[_state];
    },
    get storedError() {
      return stream[_storedError];
    },
    get controller() {
      return stream[_controller];
    },
  };
}

function createReadableStreamDefaultReaderStateView(
  reader: ReadableStreamDefaultReader,
) {
  return {
    get closedPromise() {
      return reader[_closedPromise]?.promise;
    },
    get readRequests() {
      return reader[_readRequests];
    },
    get stream() {
      return reader[_stream];
    },
  };
}

function createReadableStreamBYOBReaderStateView(
  reader: ReadableStreamBYOBReader,
) {
  return {
    get closedPromise() {
      return reader[_closedPromise]?.promise;
    },
    get readIntoRequests() {
      return reader[_readIntoRequests];
    },
    get stream() {
      return reader[_stream];
    },
  };
}

function createReadableStreamDefaultControllerStateView(
  controller: ReadableStreamDefaultController,
) {
  return {
    get cancelAlgorithm() {
      return controller[_cancelAlgorithm];
    },
    get closeRequested() {
      return controller[_closeRequested];
    },
    get desiredSize() {
      return readableStreamDefaultControllerGetDesiredSize(controller);
    },
    get pullAlgorithm() {
      return controller[_pullAlgorithm];
    },
    get pulling() {
      return controller[_pulling];
    },
    get pullAgain() {
      return controller[_pullAgain];
    },
    get queue() {
      return controller[_queue];
    },
    get queueTotalSize() {
      return controller[_queueTotalSize];
    },
    get sizeAlgorithm() {
      return controller[_strategySizeAlgorithm];
    },
    get started() {
      return controller[_started];
    },
    get stream() {
      return controller[_stream];
    },
  };
}

function createReadableByteStreamControllerStateView(
  controller: ReadableByteStreamController,
) {
  return {
    get autoAllocateChunkSize() {
      return controller[_autoAllocateChunkSize];
    },
    get byobRequest() {
      return controller[_byobRequest];
    },
    get cancelAlgorithm() {
      return controller[_cancelAlgorithm];
    },
    get closeRequested() {
      return controller[_closeRequested];
    },
    get desiredSize() {
      return readableByteStreamControllerGetDesiredSize(controller);
    },
    get pendingPullIntos() {
      return controller[_pendingPullIntos];
    },
    set pendingPullIntos(value) {
      controller[_pendingPullIntos] = value;
    },
    get pullAlgorithm() {
      return controller[_pullAlgorithm];
    },
    get pulling() {
      return controller[_pulling];
    },
    get pullAgain() {
      return controller[_pullAgain];
    },
    get queue() {
      return controller[_queue];
    },
    get queueTotalSize() {
      return controller[_queueTotalSize];
    },
    get started() {
      return controller[_started];
    },
    get stream() {
      return controller[_stream];
    },
  };
}

function isReadableStreamBYOBRequest(value: unknown) {
  return !(
    typeof value !== "object" ||
    value === null ||
    !(value as Record<symbol, unknown>)[_view]
  );
}

function isReadableByteStreamController(value: unknown) {
  return !(
    typeof value !== "object" ||
    value === null ||
    !ReflectHas(value, _pendingPullIntos)
  );
}

function readableStreamDefaultControllerHasBackpressure(
  controller: ReadableStreamDefaultController,
) {
  return readableStreamDefaultControllerGetDesiredSize(controller)! <= 0;
}

function readableStreamDefaultControllerShouldCallPull(
  controller: ReadableStreamDefaultController,
) {
  const stream = controller[_stream];
  if (!readableStreamDefaultControllerCanCloseOrEnqueue(controller)) {
    return false;
  }
  if (!controller[_started]) {
    return false;
  }
  if (
    isReadableStreamLocked(stream) &&
    readableStreamGetNumReadRequests(stream) > 0
  ) {
    return true;
  }
  return readableStreamDefaultControllerGetDesiredSize(controller)! > 0;
}

const setUpReadableByteStreamControllerFromSource =
  setUpReadableByteStreamControllerFromUnderlyingSource;
const setUpReadableStreamDefaultControllerFromSource =
  setUpReadableStreamDefaultControllerFromUnderlyingSource;

ObjectDefineProperty(ReadableStreamPrototype, kNodeWebStreamsState, {
  __proto__: null,
  configurable: true,
  get() {
    return createReadableStreamStateView(this);
  },
});
ObjectDefineProperty(ReadableStreamPrototype, kNodeWebStreamsType, {
  __proto__: null,
  configurable: true,
  value: "ReadableStream",
});
ObjectDefineProperty(ReadableStreamPrototype, kNodeMessagingTransfer, {
  __proto__: null,
  configurable: true,
  value() {
    if (!isReadableStream(this)) {
      const error: TypeError & { code?: string } = new TypeError(
        'Value of "this" must be of type ReadableStream',
      );
      error.code = "ERR_INVALID_THIS";
      throw error;
    }
  },
});
ObjectDefineProperty(
  ReadableStreamDefaultReaderPrototype,
  kNodeWebStreamsState,
  {
    __proto__: null,
    configurable: true,
    get() {
      return createReadableStreamDefaultReaderStateView(this);
    },
  },
);
ObjectDefineProperty(
  ReadableStreamDefaultReaderPrototype,
  kNodeWebStreamsType,
  {
    __proto__: null,
    configurable: true,
    value: "ReadableStreamDefaultReader",
  },
);
ObjectDefineProperty(ReadableStreamBYOBReaderPrototype, kNodeWebStreamsState, {
  __proto__: null,
  configurable: true,
  get() {
    return createReadableStreamBYOBReaderStateView(this);
  },
});
ObjectDefineProperty(ReadableStreamBYOBReaderPrototype, kNodeWebStreamsType, {
  __proto__: null,
  configurable: true,
  value: "ReadableStreamBYOBReader",
});
ObjectDefineProperty(
  ReadableStreamDefaultControllerPrototype,
  kNodeWebStreamsState,
  {
    __proto__: null,
    configurable: true,
    get() {
      return createReadableStreamDefaultControllerStateView(this);
    },
  },
);
ObjectDefineProperty(
  ReadableStreamDefaultControllerPrototype,
  kNodeWebStreamsType,
  {
    __proto__: null,
    configurable: true,
    value: "ReadableStreamDefaultController",
  },
);
ObjectDefineProperty(
  ReadableByteStreamControllerPrototype,
  kNodeWebStreamsState,
  {
    __proto__: null,
    configurable: true,
    get() {
      return createReadableByteStreamControllerStateView(this);
    },
  },
);
ObjectDefineProperty(
  ReadableByteStreamControllerPrototype,
  kNodeWebStreamsType,
  {
    __proto__: null,
    configurable: true,
    value: "ReadableByteStreamController",
  },
);
ObjectDefineProperty(ReadableStreamBYOBRequestPrototype, kNodeWebStreamsType, {
  __proto__: null,
  configurable: true,
  value: "ReadableStreamBYOBRequest",
});

export {
  _isClosedPromise,
  // Non-Public
  _state,
  // Exposed in global runtime scope
  acquireReadableStreamDefaultReader,
  ByteLengthQueuingStrategy,
  CountQueuingStrategy,
  createProxy,
  createReadableByteStream,
  createReadableStream,
  Deferred,
  errorReadableStream,
  getReadableStreamResourceBacking,
  getReadableStreamStoredError,
  getWritableStreamResourceBacking,
  isDetachedBuffer,
  isReadableByteStreamController,
  isReadableStream,
  isReadableStreamBYOBReader,
  isReadableStreamBYOBRequest,
  isReadableStreamDefaultReader,
  isReadableStreamDisturbed,
  isReadableStreamLocked,
  kNodeMessagingTransfer,
  kNodeWebStreamsState,
  kNodeWebStreamsType,
  ReadableByteStreamController,
  readableByteStreamControllerCallPullIfNeeded,
  readableByteStreamControllerClearAlgorithms,
  readableByteStreamControllerClearPendingPullIntos,
  readableByteStreamControllerClose,
  readableByteStreamControllerCommitPullIntoDescriptor,
  readableByteStreamControllerConvertPullIntoDescriptor,
  readableByteStreamControllerEnqueue,
  readableByteStreamControllerEnqueueChunkToQueue,
  readableByteStreamControllerError,
  readableByteStreamControllerFillHeadPullIntoDescriptor,
  readableByteStreamControllerFillPullIntoDescriptorFromQueue,
  readableByteStreamControllerGetDesiredSize,
  readableByteStreamControllerHandleQueueDrain,
  readableByteStreamControllerInvalidateBYOBRequest,
  readableByteStreamControllerProcessPullIntoDescriptorsUsingQueue,
  readableByteStreamControllerPullInto,
  readableByteStreamControllerRespond,
  readableByteStreamControllerRespondInClosedState,
  readableByteStreamControllerRespondInReadableState,
  readableByteStreamControllerRespondInternal,
  readableByteStreamControllerRespondWithNewView,
  readableByteStreamControllerShiftPendingPullInto,
  readableByteStreamControllerShouldCallPull,
  ReadableStream,
  ReadableStreamBYOBReader,
  ReadableStreamBYOBRequest,
  readableStreamCancel,
  readableStreamClose,
  readableStreamCollectIntoUint8Array,
  ReadableStreamDefaultController,
  readableStreamDefaultControllerCallPullIfNeeded,
  readableStreamDefaultControllerCanCloseOrEnqueue,
  readableStreamDefaultControllerClearAlgorithms,
  readableStreamDefaultControllerClose,
  readableStreamDefaultControllerEnqueue,
  readableStreamDefaultControllerError,
  readableStreamDefaultControllerGetDesiredSize,
  readableStreamDefaultControllerHasBackpressure,
  readableStreamDefaultControllerShouldCallPull,
  ReadableStreamDefaultReader,
  readableStreamDefaultReaderRead,
  readableStreamDisturb,
  readableStreamError,
  readableStreamForRid,
  readableStreamForRidUnrefable,
  readableStreamForRidUnrefableRef,
  readableStreamForRidUnrefableUnref,
  readableStreamGetNumReadIntoRequests,
  readableStreamGetNumReadRequests,
  readableStreamHasBYOBReader,
  readableStreamHasDefaultReader,
  readableStreamPipeTo,
  ReadableStreamPrototype,
  readableStreamReaderGenericCancel,
  readableStreamReaderGenericRelease,
  readableStreamTee,
  readableStreamThrowIfErrored,
  releaseReadableStreamResourceBacking,
  resourceForReadableStream,
  setUpReadableByteStreamController,
  setUpReadableByteStreamControllerFromSource,
  setUpReadableStreamBYOBReader,
  setUpReadableStreamDefaultController,
  setUpReadableStreamDefaultControllerFromSource,
  setUpReadableStreamDefaultReader,
  transferResourceStreamOwnership,
  TransformStream,
  TransformStreamDefaultController,
  WritableStream,
  writableStreamClose,
  WritableStreamDefaultController,
  WritableStreamDefaultWriter,
  writableStreamForRid,
};
