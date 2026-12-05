// Copyright 2018-2026 the Deno authors. MIT license.

import { core, internals, primordials } from "ext:core/mod.js";
import * as webidl from "ext:deno_webidl/00_webidl.js";
import {
  connectQuic,
  webtransportAccept,
  webtransportConnect,
  webtransportResetReason,
} from "ext:deno_net/03_quic.js";
import type {
  QuicBidirectionalStream,
  QuicConn,
  QuicReceiveStream,
  QuicSendStream,
  QuicWebTransportSession,
} from "ext:deno_net/03_quic.js";
import {
  assert,
  bufferSourceByteLength,
  bufferSourceBytes,
} from "ext:deno_web/00_infra.js";
import { DOMException } from "ext:deno_web/01_dom_exception.js";
import { URLPrototype } from "ext:deno_web/00_url.js";
import type { URL as URLClass } from "ext:deno_web/00_url.js";
import {
  getReadableStreamResourceBacking,
  getWritableStreamResourceBacking,
  ReadableStream,
  type ReadableStreamBYOBReader,
  type ReadableStreamDefaultReader,
  type ReadableByteStreamController,
  type ReadableStreamDefaultController,
  readableStreamForRid,
  transferResourceStreamOwnership,
  WritableStream,
  WritableStreamDefaultWriter,
  writableStreamForRid,
} from "ext:deno_web/06_streams.js";
import { getLocationHref } from "ext:deno_web/12_location.js";

const {
  ArrayBuffer,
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
  PromiseWithResolvers,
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
  TypedArrayPrototypeSet,
  TypedArrayPrototypeSubarray,
} = primordials;
const URLPrototypeToString = URLPrototype.toString;

type WebTransportCongestionControl = "default" | "throughput" | "low-latency";

interface WebTransportHash {
  algorithm: string;
  value: ArrayBuffer | ArrayBufferView;
}

/** The options `new WebTransport(url, options)` takes. */
interface WebTransportOptions {
  allowPooling?: boolean;
  requireUnreliable?: boolean;
  serverCertificateHashes?: WebTransportHash[];
  congestionControl?: WebTransportCongestionControl;
  anticipatedConcurrentIncomingUnidirectionalStreams?: number | null;
  anticipatedConcurrentIncomingBidirectionalStreams?: number | null;
  protocols?: string[];
}

/** The converted `WebTransportOptions` dictionary. */
interface ConvertedWebTransportOptions {
  allowPooling: boolean;
  requireUnreliable: boolean;
  serverCertificateHashes?: WebTransportHash[];
  congestionControl: WebTransportCongestionControl;
  anticipatedConcurrentIncomingUnidirectionalStreams: number | null;
  anticipatedConcurrentIncomingBidirectionalStreams: number | null;
  protocols: string[];
}

/** The code and reason of a closed session, or what `WebTransport.close` takes. */
interface WebTransportCloseInfo {
  closeCode?: number;
  reason?: string;
}

/** The converted `WebTransportCloseInfo` dictionary. */
interface ConvertedWebTransportCloseInfo {
  closeCode: number;
  reason: string;
}

/** The options of `createBidirectionalStream` and `createUnidirectionalStream`. */
interface WebTransportSendStreamOptions {
  sendGroup?: WebTransportSendGroup | null;
  sendOrder?: number;
  waitUntilAvailable?: boolean;
}

/** The converted `WebTransportSendStreamOptions` dictionary. */
interface ConvertedWebTransportSendStreamOptions {
  sendGroup?: WebTransportSendGroup | undefined;
  sendOrder: number;
  waitUntilAvailable: boolean;
}

/** The options `new WebTransportError(message, options)` takes. */
interface WebTransportErrorOptions {
  source?: "stream" | "session";
  streamErrorCode?: number | null;
}

/** The converted `WebTransportErrorOptions` dictionary. */
interface ConvertedWebTransportErrorOptions {
  source: "stream" | "session";
  streamErrorCode: number | null;
}

// A connection whose HTTP/3 handshake has finished.
interface WebTransportConnected extends QuicWebTransportSession {
  conn: QuicConn;
}

// An established session.
interface WebTransportSession {
  conn: QuicConn;
  sessionId: number | bigint;
  sessionIdBuf: Uint8Array;
}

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

async function readVarint(reader: ReadableStreamBYOBReader): Promise<bigint> {
  const buf = new ArrayBuffer(8);
  const { value } = await reader.read(new Uint8Array(buf, 0, 1));
  const b1 = value as Uint8Array;
  const size = 1 << (b1[0]! >> 6);
  if (size === 1) {
    return decodeVarint(b1);
  }
  const { value: bn } = await reader.read(
    new Uint8Array(TypedArrayPrototypeGetBuffer(b1), 1, size - 1),
  );
  return decodeVarint(
    new Uint8Array(TypedArrayPrototypeGetBuffer(bn as Uint8Array), 0, size),
  );
}

function equal(a: Uint8Array, b: Uint8Array): boolean {
  if (TypedArrayPrototypeGetLength(a) !== TypedArrayPrototypeGetLength(b))
    return false;
  for (let i = 0; i < TypedArrayPrototypeGetLength(a); i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const c = new Uint8Array(
    TypedArrayPrototypeGetLength(a) + TypedArrayPrototypeGetLength(b),
  );
  TypedArrayPrototypeSet(c, a, 0);
  TypedArrayPrototypeSet(c, b, TypedArrayPrototypeGetLength(a));
  return c;
}

const illegalConstructorKey = Symbol("illegalConstructorKey");

class WebTransport {
  [webidl.brand] = webidl.brand;
  #conn: QuicConn | undefined;
  #promise: Promise<WebTransportSession>;
  #ready: Promise<undefined>;
  #closed = PromiseWithResolvers<WebTransportCloseInfo | undefined>();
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
  #incomingBidirectionalStreams:
    ReadableStream<WebTransportBidirectionalStream> | undefined;
  #incomingUnidirectionalStreams:
    ReadableStream<WebTransportReceiveStream> | undefined;
  #datagrams: WebTransportDatagramDuplexStream;

  constructor(url: string | URLClass, rawOptions?: WebTransportOptions) {
    let connected: Promise<WebTransportConnected>;

    if ((url as unknown) === illegalConstructorKey) {
      connected = PromiseResolve(rawOptions as WebTransportConnected);
    } else {
      const prefix = "Failed to construct 'WebTransport'";
      webidl.requiredArguments(arguments.length, 1, prefix);
      const urlString = webidl.converters.USVString(url, prefix, "Argument 1");
      const options: ConvertedWebTransportOptions =
        webidl.converters.WebTransportOptions(rawOptions, prefix, "Argument 2");

      let parsedURL;
      try {
        parsedURL = new URL(urlString, getLocationHref());
      } catch (e) {
        throw new DOMException((e as Error).message, "SyntaxError");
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

      connected = PromisePrototypeThen(
        connectQuic({
          hostname: parsedURL.hostname,
          port: Number(parsedURL.port) || 443,
          keepAliveInterval: 4e3,
          maxIdleTimeout: 10e3,
          congestionControl: options.congestionControl,
          alpnProtocols: ["h3"],
          serverCertificateHashes: options.serverCertificateHashes,
        }),
        async (conn: QuicConn) => {
          const { connect, settingsTx, settingsRx } = await webtransportConnect(
            conn,
            FunctionPrototypeCall(URLPrototypeToString, parsedURL),
          );

          return {
            conn,
            connect,
            settingsTx,
            settingsRx,
          };
        },
      ) as Promise<WebTransportConnected>;
    }

    void PromisePrototypeCatch(connected, () =>
      this.#closed.resolve(undefined),
    );

    const promise: Promise<WebTransportSession> = PromisePrototypeThen(
      connected,
      ({ conn, connect, settingsTx, settingsRx }: WebTransportConnected) => {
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
    ) as Promise<WebTransportSession>;

    this.#promise = promise;
    this.#datagrams = new WebTransportDatagramDuplexStream(
      illegalConstructorKey,
      promise,
    );
    this.#ready = PromisePrototypeThen(
      promise,
      () => undefined,
      (e: unknown) => {
        throw new WebTransportError((e as Error).message);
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

  close(rawCloseInfo?: WebTransportCloseInfo) {
    webidl.assertBranded(this, WebTransportPrototype);
    const closeInfo: ConvertedWebTransportCloseInfo =
      webidl.converters.WebTransportCloseInfo(
        rawCloseInfo,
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

  async createBidirectionalStream(rawOptions?: WebTransportSendStreamOptions) {
    webidl.assertBranded(this, WebTransportPrototype);
    const options: ConvertedWebTransportSendStreamOptions =
      webidl.converters.WebTransportSendStreamOptions(
        rawOptions,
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
      const readerPromise = PromisePrototypeThen(
        this.#promise,
        ({ conn, sessionId }: WebTransportSession) => ({
          sessionId,
          reader: conn.incomingBidirectionalStreams.getReader(),
        }),
      ) as Promise<{
        sessionId: number | bigint;
        reader: ReadableStreamDefaultReader<QuicBidirectionalStream>;
      }>;
      this.#incomingBidirectionalStreams = new ReadableStream({
        pull: async (
          controller: ReadableStreamDefaultController<WebTransportBidirectionalStream>,
        ) => {
          const { sessionId, reader } = await readerPromise;
          const { value: bidi, done } = await reader.read();
          if (done) {
            controller.close();
          } else {
            const reader = bidi.readable.getReader({
              mode: "byob",
            }) as ReadableStreamBYOBReader;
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

  async createUnidirectionalStream(rawOptions?: WebTransportSendStreamOptions) {
    webidl.assertBranded(this, WebTransportPrototype);
    const options: ConvertedWebTransportSendStreamOptions =
      webidl.converters.WebTransportSendStreamOptions(
        rawOptions,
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
      const readerPromise = PromisePrototypeThen(
        this.#promise,
        ({ conn, sessionId }: WebTransportSession) => ({
          sessionId,
          reader: conn.incomingUnidirectionalStreams.getReader(),
        }),
      ) as Promise<{
        sessionId: number | bigint;
        reader: ReadableStreamDefaultReader<QuicReceiveStream>;
      }>;
      this.#incomingUnidirectionalStreams = new ReadableStream({
        pull: async (
          controller: ReadableStreamDefaultController<WebTransportReceiveStream>,
        ) => {
          const { reader, sessionId } = await readerPromise;
          const { value: stream, done } = await reader.read();
          if (done) {
            controller.close();
          } else {
            const reader = stream.getReader({
              mode: "byob",
            }) as ReadableStreamBYOBReader;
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

async function upgradeWebTransport(conn: QuicConn) {
  const { url, connect, settingsTx, settingsRx } =
    await webtransportAccept(conn);
  const wt = new WebTransport(
    illegalConstructorKey as never,
    {
      conn,
      connect,
      settingsTx,
      settingsRx,
    } as never,
  );
  (wt as WebTransport & { url: string }).url = url;
  return wt;
}

function readableStream(stream: QuicReceiveStream): WebTransportReceiveStream {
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
    ) as WebTransportReceiveStream;
  } catch (error) {
    core.tryClose(backing.rid);
    onClose?.();
    throw error;
  }
}

function writableStream(stream: QuicSendStream): WebTransportSendStream {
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
    onAbort: async (reason: unknown) => {
      let code: number | bigint = 0n;
      try {
        code = getWebTransportErrorCode(reason as WebTransportError) ?? 0n;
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
    ) as WebTransportSendStream;
  } catch (error) {
    core.tryClose(backing.rid);
    onClose?.();
    throw error;
  }
}

class WebTransportBidirectionalStream {
  [webidl.brand] = webidl.brand;
  #inner: QuicBidirectionalStream;
  #readable: WebTransportReceiveStream | undefined;
  #writable: WebTransportSendStream | undefined;

  constructor(key: unknown, inner: QuicBidirectionalStream) {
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
  #inner: QuicSendStream;
  #sendGroup: WebTransportSendGroup | null = null;

  constructor(
    brand: ConstructorParameters<typeof WritableStream>[0],
    key: unknown,
    inner: QuicSendStream,
  ) {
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

  set sendGroup(value: WebTransportSendGroup | null) {
    webidl.assertBranded(this, WebTransportSendStreamPrototype);
    this.#sendGroup = webidl.converters.WebTransportSendGroup(
      value,
      "Failed to execute 'sendGroup' on 'WebTransportSendStream'",
    );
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
  #inner: QuicReceiveStream;

  constructor(
    brand: ConstructorParameters<typeof ReadableStream>[0],
    key: unknown,
    inner: QuicReceiveStream,
  ) {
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
  #promise: Promise<WebTransportSession>;
  #conn: QuicConn | undefined;
  #sessionIdBuf: Uint8Array | undefined;
  #readable: ReadableStream<Uint8Array> | undefined;
  #readableController: ReadableByteStreamController | undefined;
  #writable: WritableStream<ArrayBuffer | ArrayBufferView> | undefined;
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

  constructor(key: unknown, promise: Promise<WebTransportSession>) {
    if (key !== illegalConstructorKey) {
      webidl.illegalConstructor();
    }

    this.#promise = promise;
    void PromisePrototypeThen(
      promise,
      ({ conn, sessionIdBuf }: WebTransportSession) => {
        this.#conn = conn;
        this.#sessionIdBuf = sessionIdBuf;
      },
      () => {},
    );

    void this.#receiveDatagrams();
  }

  async #receiveDatagrams() {
    let conn: QuicConn;
    let sessionIdBuf: Uint8Array;
    try {
      ({ conn, sessionIdBuf } = await this.#promise);
    } catch {
      return;
    }
    while (true) {
      const queue = this.#incomingDatagramsQueue;
      const duration = this.#incomingMaxAge ?? Infinity;

      let datagram: Uint8Array;
      try {
        datagram = await conn.readDatagram();
      } catch {
        break;
      }
      if (
        !equal(
          TypedArrayPrototypeSubarray(
            datagram,
            0,
            TypedArrayPrototypeGetLength(sessionIdBuf),
          ),
          sessionIdBuf,
        )
      ) {
        continue;
      }
      datagram = TypedArrayPrototypeSubarray(
        datagram,
        TypedArrayPrototypeGetLength(sessionIdBuf),
      );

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
        this.#readableController!.enqueue(datagram);
        promise.resolve(undefined);
      }
    }
  }

  async #sendDatagrams() {
    if (this.#sending) return;
    this.#sending = true;

    const queue = this.#outgoingDatagramsQueue;
    let conn: QuicConn;
    let sessionIdBuf: Uint8Array;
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

  set incomingMaxAge(rawValue: number | null) {
    webidl.assertBranded(this, WebTransportDatagramDuplexStreamPrototype);
    let value = webidl.converters["unrestricted double?"](
      rawValue,
      "Failed to execute 'incomingMaxAge' on 'WebTransportDatagramDuplexStream'",
    );
    if (value !== null && (value < 0 || NumberIsNaN(value))) {
      throw new RangeError("incomingMaxAge cannot be negative");
    }
    if (value === 0) value = null;
    this.#incomingMaxAge = value;
  }

  get outgoingMaxAge() {
    webidl.assertBranded(this, WebTransportDatagramDuplexStreamPrototype);
    return this.#outgoingMaxAge;
  }

  set outgoingMaxAge(rawValue: number | null) {
    webidl.assertBranded(this, WebTransportDatagramDuplexStreamPrototype);
    let value = webidl.converters["unrestricted double?"](
      rawValue,
      "Failed to execute 'outgoingMaxAge' on 'WebTransportDatagramDuplexStream'",
    );
    if (value !== null && (value < 0 || NumberIsNaN(value))) {
      throw new RangeError("outgoingMaxAge cannot be negative");
    }
    if (value === 0) value = null;
    this.#outgoingMaxAge = value;
  }

  get incomingHighWaterMark() {
    webidl.assertBranded(this, WebTransportDatagramDuplexStreamPrototype);
    return this.#incomingHighWaterMark;
  }

  set incomingHighWaterMark(rawValue: number) {
    webidl.assertBranded(this, WebTransportDatagramDuplexStreamPrototype);
    let value = webidl.converters["unrestricted double"](
      rawValue,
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

  set outgoingHighWaterMark(rawValue: number) {
    webidl.assertBranded(this, WebTransportDatagramDuplexStreamPrototype);
    let value = webidl.converters["unrestricted double"](
      rawValue,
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
      return (
        this.#conn.maxDatagramSize -
        TypedArrayPrototypeGetLength(this.#sessionIdBuf!)
      );
    }
    return 1024;
  }

  get readable() {
    webidl.assertBranded(this, WebTransportDatagramDuplexStreamPrototype);
    if (!this.#readable) {
      this.#readable = new ReadableStream(
        {
          type: "bytes",
          start: (controller: ReadableByteStreamController) => {
            void PromisePrototypeThen(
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
          pull: (controller: ReadableByteStreamController) => {
            assert(this.#incomingDatagramsPullPromise === null);
            const queue = this.#incomingDatagramsQueue;
            if (queue.length === 0) {
              this.#incomingDatagramsPullPromise = PromiseWithResolvers();
              return this.#incomingDatagramsPullPromise.promise;
            }
            const { datagram } = ArrayPrototypeShift(queue);
            if (controller.byobRequest) {
              const view = controller.byobRequest.view as Uint8Array;
              if (
                ObjectPrototypeIsPrototypeOf(DataViewPrototype, view) ||
                TypedArrayPrototypeGetLength(view) < datagram.length
              ) {
                return PromiseReject(
                  new RangeError("BYOB view is not large enough for datagram"),
                );
              }
              if (
                (view.constructor as typeof Uint8Array).BYTES_PER_ELEMENT !== 1
              ) {
                return PromiseReject(
                  new TypeError("BYOB view must be Uint8Array"),
                );
              }
              TypedArrayPrototypeSet(view, datagram);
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
      this.#writable = new WritableStream<ArrayBuffer | ArrayBufferView>({
        // https://w3c.github.io/webtransport/#writedatagrams
        write: (chunk: unknown) => {
          let data: ArrayBuffer | ArrayBufferView;
          try {
            data = webidl.converters.BufferSource(
              chunk,
              "Failed to execute 'write' on 'WebTransportDatagramDuplexStream.writable'",
              "chunk",
            );
          } catch (e) {
            return PromiseReject(e);
          }
          if (bufferSourceByteLength(data) > this.maxDatagramSize) {
            return PromiseResolve(undefined);
          }
          return new Promise((resolve, reject) => {
            // A copy of the bytes the BufferSource represents (not of its elements).
            const bytes = new Uint8Array(bufferSourceByteLength(data));
            TypedArrayPrototypeSet(bytes, bufferSourceBytes(data));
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
            void this.#sendDatagrams();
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

  constructor(
    message = "",
    rawInit: WebTransportErrorOptions | undefined = undefined,
  ) {
    super(message, "WebTransportError");
    this[webidl.brand] = webidl.brand;

    const init: ConvertedWebTransportErrorOptions = webidl.converters[
      "WebTransportErrorOptions"
    ](rawInit, "Failed to construct 'WebTransportError'", "Argument 2");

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

export type {
  ConvertedWebTransportCloseInfo,
  ConvertedWebTransportErrorOptions,
  ConvertedWebTransportOptions,
  ConvertedWebTransportSendStreamOptions,
  WebTransportCloseInfo,
  WebTransportCongestionControl,
  WebTransportErrorOptions,
  WebTransportHash,
  WebTransportOptions,
  WebTransportSendStreamOptions,
};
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
