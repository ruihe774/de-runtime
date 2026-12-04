// Copyright 2018-2026 the Deno authors. MIT license.

/* eslint-disable @typescript-eslint/no-explicit-any -- ported from untyped JS: WebIDL-converted values and internal slots are still untyped */

import { core, internals, primordials } from "ext:core/mod.js";
import * as webidl from "ext:deno_webidl/00_webidl.js";
import {
  connectQuic,
  webtransportAccept,
  webtransportConnect,
  webtransportResetReason,
} from "ext:deno_net/03_quic.js";
import { assert } from "ext:deno_web/00_infra.js";
import { DOMException } from "ext:deno_web/01_dom_exception.js";
import { URLPrototype } from "ext:deno_web/00_url.js";
import {
  getReadableStreamResourceBacking,
  getWritableStreamResourceBacking,
  ReadableStream,
  readableStreamForRid,
  transferResourceStreamOwnership,
  WritableStream,
  WritableStreamDefaultWriter,
  writableStreamForRid,
} from "ext:deno_web/06_streams.js";
import { getLocationHref } from "ext:deno_web/12_location.js";

const {
  ArrayBuffer,
  ArrayBufferPrototype,
  ArrayBufferIsView,
  ArrayPrototypeConcat,
  ArrayPrototypeShift,
  ArrayPrototypePush,
  DataView,
  DataViewPrototype,
  DataViewPrototypeGetUint16,
  DataViewPrototypeGetUint32,
  DataViewPrototypeGetBigUint64,
  DataViewPrototypeSetUint16,
  DataViewPrototypeSetUint32,
  DataViewPrototypeSetBigUint64,
  DateNow,
  FunctionPrototypeCall,
  BigInt,
  Number,
  NumberIsNaN,
  ObjectPrototypeIsPrototypeOf,
  Promise,
  PromiseReject,
  PromiseResolve,
  PromisePrototypeThen,
  PromisePrototypeCatch,
  RangeError,
  ReflectConstruct,
  Symbol,
  TypedArrayPrototypeGetBuffer,
  TypedArrayPrototypeGetByteLength,
  TypedArrayPrototypeGetByteOffset,
  TypedArrayPrototypeGetLength,
  TypeError,
  Uint8Array,
} = primordials;
const URLPrototypeToString = URLPrototype.toString;

const MAX_PRIORITY = 2_147_483_647;
const BI_WEBTRANSPORT = 0x41n;
const UNI_WEBTRANSPORT = 0x54n;
const UNI_QPACK_ENCODER = 0x02n;
const UNI_QPACK_DECODER = 0x03n;

function encodeVarint(x: number | bigint): Uint8Array {
  x = BigInt(x);
  if (x < 2n ** 6n) {
    return new Uint8Array([Number(x)]);
  }
  if (x < 2n ** 14n) {
    const s = Number((0b01n << 14n) | x);
    const a = new Uint8Array(2);
    const v = new DataView(TypedArrayPrototypeGetBuffer(a));
    DataViewPrototypeSetUint16(v, 0, s, false);
    return a;
  }
  if (x < 2n ** 30n) {
    const s = Number((0b10n << 30n) | x);
    const a = new Uint8Array(4);
    const v = new DataView(TypedArrayPrototypeGetBuffer(a));
    DataViewPrototypeSetUint32(v, 0, s, false);
    return a;
  }
  if (x < 2n ** 62n) {
    const s = (0b11n << 62n) | x;
    const a = new Uint8Array(8);
    const v = new DataView(TypedArrayPrototypeGetBuffer(a));
    DataViewPrototypeSetBigUint64(v, 0, s, false);
    return a;
  }
  throw new RangeError("invalid varint");
}

function decodeVarint(data: Uint8Array): bigint {
  const view = new DataView(
    TypedArrayPrototypeGetBuffer(data),
    TypedArrayPrototypeGetByteOffset(data),
    TypedArrayPrototypeGetByteLength(data),
  );
  const tag = data[0]! >> 6;
  switch (tag) {
    case 0b00:
      return BigInt(data[0]!);
    case 0b01: {
      const v = DataViewPrototypeGetUint16(view, 0, false);
      return BigInt(v) & (2n ** 14n - 1n);
    }
    case 0b10: {
      const v = DataViewPrototypeGetUint32(view, 0, false);
      return BigInt(v) & (2n ** 30n - 1n);
    }
    case 0b11: {
      const v = DataViewPrototypeGetBigUint64(view, 0, false);
      return v & (2n ** 62n - 1n);
    }
    default:
      throw new RangeError();
  }
}

async function readVarint(reader: any): Promise<bigint> {
  const buf = new ArrayBuffer(8);
  const { value: b1 } = await reader.read(new Uint8Array(buf, 0, 1));
  const size = 1 << (b1[0] >> 6);
  if (size === 1) {
    return decodeVarint(b1);
  }
  const { value: bn } = await reader.read(
    new Uint8Array(TypedArrayPrototypeGetBuffer(b1), 1, size - 1),
  );
  return decodeVarint(
    new Uint8Array(TypedArrayPrototypeGetBuffer(bn), 0, size),
  );
}

function equal(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const c = new Uint8Array(a.length + b.length);
  c.set(a, 0);
  c.set(b, a.length);
  return c;
}

const illegalConstructorKey = Symbol("illegalConstructorKey");

class WebTransport {
  [webidl.brand] = webidl.brand;
  #conn: any;
  #promise: Promise<any>;
  #ready: Promise<undefined>;
  // eslint-disable-next-line deno-internal/prefer-primordials -- known gap: the PromiseWithResolvers primordial exists and should replace Promise.withResolvers
  #closed = Promise.withResolvers<any>();
  // Resources that must stay reachable for the lifetime of the session
  // (the settings streams, the CONNECT stream and, if the endpoint opens them,
  // the qpack streams), so they are not closed, even though we never use them.
  #retained: unknown[] = [];
  #headerUni: Uint8Array | undefined;
  #headerBi: Uint8Array | undefined;
  #reliability = "pending";
  #congestionControl = "default";
  #anticipatedConcurrentIncomingBidirectionalStreams: number | null = null;
  #anticipatedConcurrentIncomingUnidirectionalStreams: number | null = null;
  #incomingBidirectionalStreams: ReadableStream | undefined;
  #incomingUnidirectionalStreams: ReadableStream | undefined;
  #datagrams: WebTransportDatagramDuplexStream;

  constructor(url: any, options?: any) {
    let promise: Promise<any>;

    if (url === illegalConstructorKey) {
      promise = PromiseResolve(options);
    } else {
      const prefix = "Failed to construct 'WebTransport'";
      webidl.requiredArguments(arguments.length, 1, prefix);
      url = webidl.converters.USVString(url, prefix, "Argument 1");
      options = webidl.converters.WebTransportOptions(
        options,
        prefix,
        "Argument 2",
      );

      let parsedURL;
      try {
        parsedURL = new URL(url, getLocationHref());
      } catch (e: any) {
        throw new DOMException(e.message, "SyntaxError");
      }

      switch (options.congestionControl) {
        case "throughput":
          this.#congestionControl = "throughput";
          break;
        case "low-latency":
          this.#congestionControl = "low-latency";
          break;
        default:
          this.#congestionControl = "default";
      }
      this.#anticipatedConcurrentIncomingBidirectionalStreams =
        options.anticipatedConcurrentIncomingBidirectionalStreams;
      this.#anticipatedConcurrentIncomingUnidirectionalStreams =
        options.anticipatedConcurrentIncomingUnidirectionalStreams;

      promise = PromisePrototypeThen(
        connectQuic({
          hostname: parsedURL.hostname,
          port: Number(parsedURL.port) || 443,
          keepAliveInterval: 4e3,
          maxIdleTimeout: 10e3,
          congestionControl: options.congestionControl,
          alpnProtocols: ["h3"],
          serverCertificateHashes: options.serverCertificateHashes,
        }),
        async (conn: any) => {
          const { connect, settingsTx, settingsRx } =
            (await webtransportConnect(
              conn,
              FunctionPrototypeCall(URLPrototypeToString, parsedURL),
            )) as any;

          return {
            conn,
            connect,
            settingsTx,
            settingsRx,
          };
        },
      );
    }

    PromisePrototypeCatch(promise, () => this.#closed.resolve(undefined));

    promise = PromisePrototypeThen(
      promise,
      ({ conn, connect, settingsTx, settingsRx }: any) => {
        this.#conn = conn;
        this.#closed.resolve(conn.closed);

        const sessionId = connect.writable.id;
        const sessionIdBuf = encodeVarint(sessionId);
        this.#headerBi = concat(encodeVarint(BI_WEBTRANSPORT), sessionIdBuf);
        this.#headerUni = concat(encodeVarint(UNI_WEBTRANSPORT), sessionIdBuf);

        ArrayPrototypePush(this.#retained, settingsTx, settingsRx, connect);

        this.#reliability = "supports-unreliable";

        return { conn, sessionId, sessionIdBuf };
      },
    );

    this.#promise = promise;
    this.#datagrams = new WebTransportDatagramDuplexStream(
      illegalConstructorKey,
      promise,
    );
    this.#ready = PromisePrototypeThen(
      promise,
      () => undefined,
      (e: any) => {
        throw new WebTransportError(e.message);
      },
    ) as Promise<undefined>;
  }

  getStats() {
    webidl.assertBranded(this, WebTransportPrototype);
    return PromiseResolve({
      bytesSent: 0,
      packetsSent: 0,
      bytesLost: 0,
      packetsLost: 0,
      bytesReceived: 0,
      packetsReceived: 0,
      smoothedRtt: 0,
      rttVariation: 0,
      minRtt: 0,
      estimatedSendRate: null,
      atSendCapacity: false,
    });
  }

  get ready() {
    webidl.assertBranded(this, WebTransportPrototype);
    return this.#ready;
  }

  get reliability() {
    webidl.assertBranded(this, WebTransportPrototype);
    return this.#reliability;
  }

  get congestionControl() {
    webidl.assertBranded(this, WebTransportPrototype);
    return this.#congestionControl;
  }

  get anticipatedConcurrentIncomingUnidirectionalStreams() {
    webidl.assertBranded(this, WebTransportPrototype);
    return this.#anticipatedConcurrentIncomingUnidirectionalStreams;
  }

  get anticipatedConcurrentIncomingBidirectionalStreams() {
    webidl.assertBranded(this, WebTransportPrototype);
    return this.#anticipatedConcurrentIncomingBidirectionalStreams;
  }

  get closed() {
    webidl.assertBranded(this, WebTransportPrototype);
    return this.#closed.promise;
  }

  close(closeInfo?: any) {
    webidl.assertBranded(this, WebTransportPrototype);
    closeInfo = webidl.converters.WebTransportCloseInfo(
      closeInfo,
      "Failed to execute 'close' on 'WebTransport'",
      "Argument 1",
    );
    if (!this.#conn) {
      throw new WebTransportError("WebTransport is not connected", {
        source: "session",
      });
    }
    this.#conn.close({
      closeCode: closeInfo.closeCode,
      reason: closeInfo.reason,
    });
  }

  get datagrams() {
    webidl.assertBranded(this, WebTransportPrototype);
    return this.#datagrams;
  }

  async createBidirectionalStream(options?: any) {
    webidl.assertBranded(this, WebTransportPrototype);
    options = webidl.converters.WebTransportSendStreamOptions(
      options,
      "Failed to execute 'createBidirectionalStream' on 'WebTransport'",
      "Argument 1",
    );

    const { conn } = await this.#promise;
    const bidi = await conn.createBidirectionalStream({
      waitUntilAvailable: options.waitUntilAvailable,
    });

    bidi.writable.sendOrder = MAX_PRIORITY;
    const writer = bidi.writable.getWriter();
    await writer.write(this.#headerBi);
    writer.releaseLock();
    bidi.writable.sendOrder = options.sendOrder || 0;

    const wrapper = new WebTransportBidirectionalStream(
      illegalConstructorKey,
      bidi,
    );
    if (options.sendGroup) {
      wrapper.writable.sendGroup = options.sendGroup;
    }

    return wrapper;
  }

  get incomingBidirectionalStreams() {
    webidl.assertBranded(this, WebTransportPrototype);
    if (!this.#incomingBidirectionalStreams) {
      const readerPromise: Promise<any> = PromisePrototypeThen(
        this.#promise,
        ({ conn, sessionId }: any) => ({
          sessionId,
          reader: conn.incomingBidirectionalStreams.getReader(),
        }),
      );
      this.#incomingBidirectionalStreams = new ReadableStream({
        pull: async (controller: any) => {
          const { sessionId, reader } = await readerPromise;
          const { value: bidi, done } = await reader.read();
          if (done) {
            controller.close();
          } else {
            const reader = bidi.readable.getReader({ mode: "byob" });
            try {
              const type = await readVarint(reader);
              if (type !== BI_WEBTRANSPORT) return;
              const sid = await readVarint(reader);
              if (sid !== sessionId) return;
              controller.enqueue(
                new WebTransportBidirectionalStream(
                  illegalConstructorKey,
                  bidi,
                ),
              );
            } finally {
              reader.releaseLock();
            }
          }
        },
      });
    }
    return this.#incomingBidirectionalStreams;
  }

  async createUnidirectionalStream(options?: any) {
    webidl.assertBranded(this, WebTransportPrototype);
    options = webidl.converters.WebTransportSendStreamOptions(
      options,
      "Failed to execute 'createUnidirectionalStream' on 'WebTransport'",
      "Argument 1",
    );

    const { conn } = await this.#promise;
    const stream = await conn.createUnidirectionalStream({
      waitUntilAvailable: options.waitUntilAvailable,
    });

    stream.sendOrder = MAX_PRIORITY;
    const writer = stream.getWriter();
    await writer.write(this.#headerUni);
    writer.releaseLock();
    stream.sendOrder = options.sendOrder || 0;

    const wrapper = writableStream(stream);
    if (options.sendGroup) {
      wrapper.sendGroup = options.sendGroup;
    }

    return wrapper;
  }

  get incomingUnidirectionalStreams() {
    webidl.assertBranded(this, WebTransportPrototype);

    if (!this.#incomingUnidirectionalStreams) {
      const readerPromise: Promise<any> = PromisePrototypeThen(
        this.#promise,
        ({ conn, sessionId }: any) => ({
          sessionId,
          reader: conn.incomingUnidirectionalStreams.getReader(),
        }),
      );
      this.#incomingUnidirectionalStreams = new ReadableStream({
        pull: async (controller: any) => {
          const { reader, sessionId } = await readerPromise;
          const { value: stream, done } = await reader.read();
          if (done) {
            controller.close();
          } else {
            const reader = stream.getReader({ mode: "byob" });
            try {
              const type = await readVarint(reader);
              switch (type) {
                case UNI_QPACK_ENCODER:
                  ArrayPrototypePush(this.#retained, stream);
                  return;
                case UNI_QPACK_DECODER:
                  ArrayPrototypePush(this.#retained, stream);
                  return;
                case UNI_WEBTRANSPORT: {
                  const sid = await readVarint(reader);
                  if (sid === sessionId) {
                    controller.enqueue(readableStream(stream));
                  }
                  break;
                }
                default:
                  break;
              }
            } finally {
              reader.releaseLock();
            }
          }
        },
      });
    }

    return this.#incomingUnidirectionalStreams;
  }

  createSendGroup() {
    webidl.assertBranded(this, WebTransportPrototype);

    return new WebTransportSendGroup(illegalConstructorKey);
  }

  static get supportsReliableOnly() {
    return false;
  }
}
webidl.configureInterface(WebTransport);
const WebTransportPrototype = WebTransport.prototype;

async function upgradeWebTransport(conn: any) {
  const { url, connect, settingsTx, settingsRx } = (await webtransportAccept(
    conn,
  )) as any;
  const wt = new WebTransport(illegalConstructorKey, {
    conn,
    connect,
    settingsTx,
    settingsRx,
  });
  (wt as any).url = url;
  return wt;
}

function readableStream(stream: any): any {
  const backing = getReadableStreamResourceBacking(stream)!;
  const onClose = transferResourceStreamOwnership(stream);
  try {
    return readableStreamForRid(
      backing.rid,
      true,
      (...args: unknown[]) =>
        ReflectConstruct(
          WebTransportReceiveStream,
          ArrayPrototypeConcat(args, [illegalConstructorKey, stream]),
        ),
      undefined,
      onClose,
    );
  } catch (error) {
    core.tryClose(backing.rid);
    onClose?.();
    throw error;
  }
}

function writableStream(stream: any): any {
  const backing = getWritableStreamResourceBacking(stream)!;
  const onClose = transferResourceStreamOwnership(stream);
  const options = {
    __proto__: null,
    onShutdown: async () => {
      const writer = stream.getWriter();
      try {
        await writer.close();
      } finally {
        writer.releaseLock();
      }
    },
    onAbort: async (reason: any) => {
      let code: number | bigint = 0n;
      try {
        code = getWebTransportErrorCode(reason) ?? 0n;
      } catch {
        // Non-WebTransportError reasons map to zero.
      }

      const writer = stream.getWriter();
      try {
        return await writer.abort(webtransportResetReason(BigInt(code)));
      } finally {
        writer.releaseLock();
      }
    },
    onClose,
  };
  try {
    return writableStreamForRid(
      backing.rid,
      true,
      (...args: unknown[]) =>
        ReflectConstruct(
          WebTransportSendStream,
          ArrayPrototypeConcat(args, [illegalConstructorKey, stream]),
        ),
      options,
    );
  } catch (error) {
    core.tryClose(backing.rid);
    onClose?.();
    throw error;
  }
}

class WebTransportBidirectionalStream {
  [webidl.brand] = webidl.brand;
  #inner: any;
  #readable: any;
  #writable: any;

  constructor(key: unknown, inner: any) {
    if (key !== illegalConstructorKey) {
      webidl.illegalConstructor();
    }
    this.#inner = inner;
  }

  get readable() {
    webidl.assertBranded(this, WebTransportBidirectionalStreamPrototype);
    if (!this.#readable) {
      this.#readable = readableStream(this.#inner.readable);
    }
    return this.#readable;
  }

  get writable() {
    webidl.assertBranded(this, WebTransportBidirectionalStreamPrototype);
    if (!this.#writable) {
      this.#writable = writableStream(this.#inner.writable);
    }
    return this.#writable;
  }
}
webidl.configureInterface(WebTransportBidirectionalStream);
const WebTransportBidirectionalStreamPrototype =
  WebTransportBidirectionalStream.prototype;

class WebTransportSendStream extends WritableStream {
  override [webidl.brand]: typeof webidl.brand = webidl.brand;
  #inner: any;
  #sendGroup: WebTransportSendGroup | null = null;

  constructor(brand: any, key: unknown, inner: any) {
    if (key !== illegalConstructorKey) {
      webidl.illegalConstructor();
    }
    super(brand);
    this.#inner = inner;
  }

  get sendGroup() {
    webidl.assertBranded(this, WebTransportSendStreamPrototype);
    return this.#sendGroup;
  }

  set sendGroup(value: any) {
    webidl.assertBranded(this, WebTransportSendStreamPrototype);
    value = webidl.converters.WebTransportSendGroup(
      value,
      "Failed to execute 'sendGroup' on 'WebTransportSendStream'",
    );
    this.#sendGroup = value;
  }

  get sendOrder() {
    webidl.assertBranded(this, WebTransportSendStreamPrototype);
    return this.#inner.sendOrder;
  }

  set sendOrder(sendOrder: number) {
    webidl.assertBranded(this, WebTransportSendStreamPrototype);
    sendOrder = webidl.converters["long long"](
      sendOrder,
      "Failed to execute 'sendOrder' on 'WebTransportSendStream'",
    );
    this.#inner.sendOrder = sendOrder;
  }

  getStats() {
    webidl.assertBranded(this, WebTransportSendStreamPrototype);
    return PromiseResolve({
      bytesWritten: 0,
      bytesSent: 0,
      bytesAcknowledged: 0,
    });
  }

  override getWriter() {
    webidl.assertBranded(this, WebTransportSendStreamPrototype);
    return new WebTransportWriter(this);
  }
}
webidl.configureInterface(WebTransportSendStream);
const WebTransportSendStreamPrototype = WebTransportSendStream.prototype;

class WebTransportReceiveStream extends ReadableStream {
  override [webidl.brand]: typeof webidl.brand = webidl.brand;
  #inner: any;

  constructor(brand: any, key: unknown, inner: any) {
    if (key !== illegalConstructorKey) {
      webidl.illegalConstructor();
    }
    super(brand);
    // Keeps the original stream reachable (its resource is owned by this one).
    this.#inner = inner;
    void this.#inner;
  }

  getStats() {
    webidl.assertBranded(this, WebTransportReceiveStreamPrototype);
    return PromiseResolve({
      bytesReceived: 0,
      bytesRead: 0,
    });
  }
}
webidl.configureInterface(WebTransportReceiveStream);
const WebTransportReceiveStreamPrototype = WebTransportReceiveStream.prototype;

class WebTransportWriter extends WritableStreamDefaultWriter {
  override [webidl.brand]: typeof webidl.brand = webidl.brand;
}
webidl.configureInterface(WebTransportWriter);

class WebTransportDatagramDuplexStream {
  [webidl.brand] = webidl.brand;
  #promise: Promise<any>;
  #conn: any;
  #sessionIdBuf: Uint8Array | undefined;
  #readable: ReadableStream | undefined;
  #readableController: any;
  #writable: WritableStream | undefined;
  #incomingMaxAge: number | null = Infinity;
  #outgoingMaxAge: number | null = Infinity;
  #incomingHighWaterMark = 1;
  #outgoingHighWaterMark = 5;
  #incomingDatagramsPullPromise: PromiseWithResolvers<undefined> | null = null;
  #incomingDatagramsQueue: { datagram: Uint8Array; timestamp: number }[] = [];
  #outgoingDatagramsQueue: {
    bytes: Uint8Array;
    timestamp: number;
    promise: {
      resolve: (value: undefined) => void;
      reject: (e: unknown) => void;
    };
  }[] = [];
  #sending = false;

  constructor(key: unknown, promise: Promise<any>) {
    if (key !== illegalConstructorKey) {
      webidl.illegalConstructor();
    }

    this.#promise = promise;
    PromisePrototypeThen(
      promise,
      ({ conn, sessionIdBuf }: any) => {
        this.#conn = conn;
        this.#sessionIdBuf = sessionIdBuf;
      },
      () => {},
    );

    this.#receiveDatagrams();
  }

  async #receiveDatagrams() {
    let conn;
    let sessionIdBuf;
    try {
      ({ conn, sessionIdBuf } = await this.#promise);
    } catch {
      return;
    }
    while (true) {
      const queue = this.#incomingDatagramsQueue;
      const duration = this.#incomingMaxAge ?? Infinity;

      let datagram;
      try {
        datagram = await conn.readDatagram();
      } catch {
        break;
      }
      if (!equal(datagram.subarray(0, sessionIdBuf.length), sessionIdBuf)) {
        continue;
      }
      datagram = datagram.subarray(sessionIdBuf.length);

      ArrayPrototypePush(queue, { datagram, timestamp: DateNow() });

      let toBeRemoved = queue.length - this.#incomingHighWaterMark;
      while (toBeRemoved > 0) {
        ArrayPrototypeShift(queue);
        toBeRemoved--;
      }

      while (queue.length > 0) {
        const { timestamp } = queue[0]!;
        if (DateNow() - timestamp > duration) {
          ArrayPrototypeShift(queue);
        } else {
          break;
        }
      }

      if (queue.length > 0 && this.#incomingDatagramsPullPromise) {
        const { datagram } = ArrayPrototypeShift(queue);
        const promise = this.#incomingDatagramsPullPromise;
        this.#incomingDatagramsPullPromise = null;
        this.#readableController.enqueue(datagram);
        promise.resolve(undefined);
      }
    }
  }

  async #sendDatagrams() {
    if (this.#sending) return;
    this.#sending = true;

    const queue = this.#outgoingDatagramsQueue;
    let conn;
    let sessionIdBuf;
    try {
      ({ conn, sessionIdBuf } = await this.#promise);
    } catch (error) {
      while (queue.length > 0) {
        const { promise } = ArrayPrototypeShift(queue);
        promise.reject(error);
      }
      this.#sending = false;
      return;
    }

    const duration = this.#outgoingMaxAge ?? Infinity;
    while (queue.length > 0) {
      const { bytes, timestamp, promise } = ArrayPrototypeShift(queue);

      if (DateNow() - timestamp > duration) {
        promise.resolve(undefined);
        continue;
      }

      if (bytes.length <= this.maxDatagramSize) {
        const datagram = concat(sessionIdBuf, bytes);
        try {
          await conn.sendDatagram(datagram);
        } catch {
          break;
        }
      }

      promise.resolve(undefined);
    }

    this.#sending = false;
  }

  get incomingMaxAge() {
    webidl.assertBranded(this, WebTransportDatagramDuplexStreamPrototype);
    return this.#incomingMaxAge;
  }

  set incomingMaxAge(value: any) {
    webidl.assertBranded(this, WebTransportDatagramDuplexStreamPrototype);
    value = webidl.converters["unrestricted double?"](
      value,
      "Failed to execute 'incomingMaxAge' on 'WebTransportDatagramDuplexStream'",
    );
    if (value < 0 || NumberIsNaN(value)) {
      throw new RangeError("incomingMaxAge cannot be negative");
    }
    if (value === 0) value = null;
    this.#incomingMaxAge = value;
  }

  get outgoingMaxAge() {
    webidl.assertBranded(this, WebTransportDatagramDuplexStreamPrototype);
    return this.#outgoingMaxAge;
  }

  set outgoingMaxAge(value: any) {
    webidl.assertBranded(this, WebTransportDatagramDuplexStreamPrototype);
    value = webidl.converters["unrestricted double?"](
      value,
      "Failed to execute 'outgoingMaxAge' on 'WebTransportDatagramDuplexStream'",
    );
    if (value < 0 || NumberIsNaN(value)) {
      throw new RangeError("outgoingMaxAge cannot be negative");
    }
    if (value === 0) value = null;
    this.#outgoingMaxAge = value;
  }

  get incomingHighWaterMark() {
    webidl.assertBranded(this, WebTransportDatagramDuplexStreamPrototype);
    return this.#incomingHighWaterMark;
  }

  set incomingHighWaterMark(value: any) {
    webidl.assertBranded(this, WebTransportDatagramDuplexStreamPrototype);
    value = webidl.converters["unrestricted double"](
      value,
      "Failed to execute 'incomingHighWaterMark' on 'WebTransportDatagramDuplexStream'",
    );
    if (value < 0 || NumberIsNaN(value)) {
      throw new RangeError("incomingHighWaterMark cannot be negative");
    }
    if (value < 1) value = 1;
    this.#incomingHighWaterMark = value;
  }

  get outgoingHighWaterMark() {
    webidl.assertBranded(this, WebTransportDatagramDuplexStreamPrototype);
    return this.#outgoingHighWaterMark;
  }

  set outgoingHighWaterMark(value: any) {
    webidl.assertBranded(this, WebTransportDatagramDuplexStreamPrototype);
    value = webidl.converters["unrestricted double"](
      value,
      "Failed to execute 'outgoingHighWaterMark' on 'WebTransportDatagramDuplexStream'",
    );
    if (value < 0 || NumberIsNaN(value)) {
      throw new RangeError("outgoingHighWaterMark cannot be negative");
    }
    if (value < 1) value = 1;
    this.#outgoingHighWaterMark = value;
  }

  get maxDatagramSize() {
    webidl.assertBranded(this, WebTransportDatagramDuplexStreamPrototype);
    if (this.#conn) {
      return this.#conn.maxDatagramSize - this.#sessionIdBuf!.length;
    }
    return 1024;
  }

  get readable() {
    webidl.assertBranded(this, WebTransportDatagramDuplexStreamPrototype);
    if (!this.#readable) {
      this.#readable = new ReadableStream(
        {
          type: "bytes",
          start: (controller: any) => {
            PromisePrototypeThen(
              PromisePrototypeThen(this.#promise, ({ conn }) => conn.closed),
              () => {
                try {
                  controller.close();
                } catch {
                  // nothing
                }
              },
              () => {
                try {
                  controller.close();
                } catch {
                  // nothing
                }
              },
            );
            this.#readableController = controller;
          },
          pull: (controller: any) => {
            assert(this.#incomingDatagramsPullPromise === null);
            const queue = this.#incomingDatagramsQueue;
            if (queue.length === 0) {
              // eslint-disable-next-line deno-internal/prefer-primordials -- known gap: the PromiseWithResolvers primordial exists and should replace Promise.withResolvers
              this.#incomingDatagramsPullPromise = Promise.withResolvers();
              return this.#incomingDatagramsPullPromise.promise;
            }
            const { datagram } = ArrayPrototypeShift(queue);
            if (controller.byobRequest) {
              const view = controller.byobRequest.view;
              if (
                ObjectPrototypeIsPrototypeOf(DataViewPrototype, view) ||
                TypedArrayPrototypeGetLength(view) < datagram.length
              ) {
                return PromiseReject(
                  new RangeError("BYOB view is not large enough for datagram"),
                );
              }
              if (view.constructor.BYTES_PER_ELEMENT !== 1) {
                return PromiseReject(
                  new TypeError("BYOB view must be Uint8Array"),
                );
              }
              view.set(datagram);
              controller.byobRequest.respond(datagram.length);
            } else {
              controller.enqueue(datagram);
            }
            return PromiseResolve(undefined);
          },
        },
        { highWaterMark: 0 },
      );
    }
    return this.#readable;
  }

  get writable() {
    webidl.assertBranded(this, WebTransportDatagramDuplexStreamPrototype);
    if (!this.#writable) {
      this.#writable = new WritableStream({
        write: (data: any) => {
          if (!(
            ObjectPrototypeIsPrototypeOf(ArrayBufferPrototype, data) ||
            ArrayBufferIsView(data)
          )) {
            return PromiseReject(new TypeError("Invalid BYOB view"));
          }
          if (data.length > this.maxDatagramSize) {
            return PromiseResolve(undefined);
          }
          return new Promise((resolve, reject) => {
            const bytes = new Uint8Array(data.length);
            bytes.set(data);
            const chunk = {
              bytes,
              timestamp: DateNow(),
              promise: { resolve, reject },
            };
            ArrayPrototypePush(this.#outgoingDatagramsQueue, chunk);
            if (
              this.#outgoingDatagramsQueue.length < this.#outgoingHighWaterMark
            ) {
              resolve(undefined);
            }
            this.#sendDatagrams();
          });
        },
      });
    }
    return this.#writable;
  }
}
webidl.configureInterface(WebTransportDatagramDuplexStream);
const WebTransportDatagramDuplexStreamPrototype =
  WebTransportDatagramDuplexStream.prototype;

class WebTransportSendGroup {
  constructor(key: unknown) {
    if (key !== illegalConstructorKey) {
      webidl.illegalConstructor();
    }
  }

  getStats() {
    webidl.assertBranded(this, WebTransportSendGroupPrototype);
    return PromiseResolve({
      bytesWritten: 0,
      bytesSent: 0,
      bytesAcknowledged: 0,
    });
  }
}
webidl.configureInterface(WebTransportSendGroup);
const WebTransportSendGroupPrototype = WebTransportSendGroup.prototype;

let getWebTransportErrorCode: (
  error: WebTransportError,
) => number | bigint | null | undefined;

class WebTransportError extends DOMException {
  #source: string;
  #streamErrorCode: number | null;

  constructor(message = "", init: any = undefined) {
    super(message, "WebTransportError");
    this[webidl.brand] = webidl.brand;

    init = webidl.converters["WebTransportErrorOptions"](
      init,
      "Failed to construct 'WebTransportError'",
      "Argument 2",
    );

    this.#source = init.source;
    this.#streamErrorCode = init.streamErrorCode;
  }

  get source() {
    webidl.assertBranded(this, WebTransportErrorPrototype);
    return this.#source;
  }

  get streamErrorCode() {
    webidl.assertBranded(this, WebTransportErrorPrototype);
    return this.#streamErrorCode;
  }

  static {
    getWebTransportErrorCode = (error: WebTransportError) =>
      error.#streamErrorCode;
  }
}
webidl.configureInterface(WebTransportError);
const WebTransportErrorPrototype = WebTransportError.prototype;

webidl.converters.WebTransportSendGroup = webidl.createInterfaceConverter(
  "WebTransportSendGroup",
  WebTransportSendGroupPrototype,
);

webidl.converters.WebTransportSendStreamOptions =
  webidl.createDictionaryConverter("WebTransportSendStreamOptions", [
    {
      key: "sendGroup",
      converter: webidl.converters.WebTransportSendGroup,
    },
    {
      key: "sendOrder",
      converter: webidl.converters["long long"],
      defaultValue: 0,
    },
    {
      key: "waitUntilAvailable",
      converter: webidl.converters.boolean,
      defaultValue: false,
    },
  ]);

webidl.converters.WebTransportCloseInfo = webidl.createDictionaryConverter(
  "WebTransportCloseInfo",
  [
    {
      key: "closeCode",
      converter: webidl.converters["unsigned long"],
      defaultValue: 0,
    },
    {
      key: "reason",
      converter: webidl.converters.USVString,
      defaultValue: "",
    },
  ],
);

webidl.converters.WebTransportHash = webidl.createDictionaryConverter(
  "WebTransportHash",
  [
    {
      key: "algorithm",
      converter: webidl.converters.DOMString,
    },
    {
      key: "value",
      converter: webidl.converters.BufferSource,
    },
  ],
);

webidl.converters["sequence<WebTransportHash>"] =
  webidl.createSequenceConverter(webidl.converters.WebTransportHash);

webidl.converters.WebTransportCongestionControl = webidl.createEnumConverter(
  "WebTransportCongestionControl",
  ["default", "throughput", "low-latency"],
);

webidl.converters.WebTransportOptions = webidl.createDictionaryConverter(
  "WebTransportOptions",
  [
    {
      key: "allowPooling",
      converter: webidl.converters.boolean,
      defaultValue: false,
    },
    {
      key: "requireUnreliable",
      converter: webidl.converters.boolean,
      defaultValue: false,
    },
    {
      key: "serverCertificateHashes",
      converter: webidl.converters["sequence<WebTransportHash>"],
    },
    {
      key: "congestionControl",
      converter: webidl.converters.WebTransportCongestionControl,
      defaultValue: "default",
    },
    {
      key: "anticipatedConcurrentIncomingUnidirectionalStreams",
      converter: webidl.converters["unsigned short?"],
      defaultValue: null,
    },
    {
      key: "anticipatedConcurrentIncomingBidirectionalStreams",
      converter: webidl.converters["unsigned short?"],
      defaultValue: null,
    },
    {
      key: "protocols",
      converter: webidl.converters["sequence<DOMString>"],
      defaultValue: [],
    },
  ],
);

webidl.converters.WebTransportErrorSource = webidl.createEnumConverter(
  "WebTransportErrorSource",
  ["stream", "session"],
);

webidl.converters.WebTransportErrorOptions = webidl.createDictionaryConverter(
  "WebTransportErrorOptions",
  [
    {
      key: "source",
      converter: webidl.converters.WebTransportErrorSource,
      defaultValue: "stream",
    },
    {
      key: "streamErrorCode",
      converter: webidl.converters["unsigned long?"],
      defaultValue: null,
    },
  ],
);

// For the smoke tests (tests/smoke/webtransport_varint.ts).
internals.webTransportVarint = { encodeVarint, decodeVarint };

export {
  upgradeWebTransport,
  WebTransport,
  WebTransportBidirectionalStream,
  WebTransportDatagramDuplexStream,
  WebTransportError,
  WebTransportReceiveStream,
  WebTransportSendGroup,
  WebTransportSendStream,
};
