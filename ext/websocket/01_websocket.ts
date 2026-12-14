// Copyright 2018-2026 the Deno authors. MIT license.

import type { Blob as BlobClass } from "ext:deno_web/09_file.js";
import { core, internals, primordials } from "ext:core/mod.js";
import {
  op_ws_check_permission_and_cancel_handle,
  op_ws_close,
  op_ws_create,
  op_ws_get_buffer,
  op_ws_get_buffer_as_string,
  op_ws_get_buffered_amount,
  op_ws_get_error,
  op_ws_next_event,
  op_ws_send_binary,
  op_ws_send_binary_ab,
  op_ws_send_ping,
  op_ws_send_text,
} from "ext:core/ops";
const { isAnyArrayBuffer, isArrayBuffer, internalRidSymbol } = core;
const {
  ObjectCreate,
  ArrayBufferIsView,
  ArrayIsArray,
  ArrayPrototypeJoin,
  ArrayPrototypeMap,
  ArrayPrototypePush,
  ArrayPrototypeShift,
  ArrayPrototypeSome,
  DateNow,
  decodeURIComponent,
  Error,
  ErrorPrototypeToString,
  ObjectDefineProperties,
  ObjectPrototypeIsPrototypeOf,
  PromisePrototypeCatch,
  PromisePrototypeThen,
  PromiseWithResolvers,
  RegExpPrototypeExec,
  SafeSet,
  SetPrototypeGetSize,
  String,
  StringPrototypeEndsWith,
  StringPrototypeToLowerCase,
  Symbol,
  SymbolFor,
  SymbolIterator,
  TypedArrayPrototypeGetBuffer,
  TypedArrayPrototypeGetByteLength,
  TypeError,
  Uint8ArrayPrototypeToBase64,
} = primordials;

import { URL } from "ext:deno_web/00_url.js";
import * as webidl from "ext:deno_webidl/00_webidl.js";
import { createFilteredInspectProxy } from "ext:deno_web/00_inspect_proxy.js";
import {
  byteLowerCase,
  HTTP_TOKEN_CODE_POINT_RE,
} from "ext:deno_web/00_infra.js";
import { DOMException } from "ext:deno_web/01_dom_exception.js";
import {
  CloseEvent,
  defineEventHandler,
  dispatch,
  ErrorEvent,
  Event,
  EventTarget,
  MessageEvent,
  setIsTrusted,
} from "ext:deno_web/02_event.js";
import { Blob, BlobPrototype } from "ext:deno_web/09_file.js";
import { getLocationHref } from "ext:deno_web/12_location.js";
import {
  fillHeaders,
  headerListFromHeaders,
  headersFromHeaderList,
} from "ext:deno_fetch/20_headers.js";
import { HttpClientPrototype } from "ext:deno_fetch/22_http_client.js";

const kNodeUndiciDispatcherOptions = SymbolFor(
  "Deno.internal.node.undici.dispatcherOptions",
);
const kNodeUndiciGlobalDispatcher = SymbolFor(
  "Deno.internal.node.undici.globalDispatcher",
);

webidl.converters["WebSocketInit"] = webidl.createDictionaryConverter(
  "WebSocketInit",
  [
    {
      key: "headers",
      converter: webidl.converters["HeadersInit"],
    },
    {
      key: "protocols",
      converter: webidl.converters["sequence<DOMString>"],
    },
    { key: "client", converter: webidl.converters.any },
    { key: "dispatcher", converter: webidl.converters.any },
  ],
);

webidl.converters["WebSocketInit or sequence<DOMString> or DOMString"] = (
  V: unknown,
  prefix?: string,
  context?: string,
  opts?: webidl.ConverterOptions,
) => {
  // Union for (WebSocketInit or sequence<DOMString> or DOMString)
  if (V === null || V === undefined) {
    return webidl.converters["WebSocketInit"](V, prefix, context, opts);
  }
  if (webidl.type(V) === "Object" && V !== null) {
    if ((V as Record<symbol, unknown>)[SymbolIterator] !== undefined) {
      return webidl.converters["sequence<DOMString>"](V, prefix, context, opts);
    }
    return webidl.converters["WebSocketInit"](V, prefix, context, opts);
  }
  return webidl.converters.DOMString(V, prefix, context, opts);
};

webidl.converters["WebSocketSend"] = (
  V: unknown,
  prefix?: string,
  context?: string,
  opts?: webidl.ConverterOptions,
) => {
  // Union for (Blob or ArrayBufferView or ArrayBuffer or USVString)
  if (ObjectPrototypeIsPrototypeOf(BlobPrototype, V as object)) {
    return webidl.converters["Blob"](V, prefix, context, opts);
  }
  if (typeof V === "object") {
    if (isAnyArrayBuffer(V)) {
      return webidl.converters["ArrayBuffer"](V, prefix, context, opts);
    }
    if (ArrayBufferIsView(V)) {
      return webidl.converters["ArrayBufferView"](V, prefix, context, opts);
    }
  }
  return webidl.converters["USVString"](V, prefix, context, opts);
};

/** role */
const SERVER = 0;
const CLIENT = 1;

/** state */
const CONNECTING = 0;
const OPEN = 1;
const CLOSING = 2;
const CLOSED = 3;

const _readyState: unique symbol = Symbol("[[readyState]]") as never;
const _url: unique symbol = Symbol("[[url]]") as never;
const _rid: unique symbol = Symbol("[[rid]]") as never;
const _role: unique symbol = Symbol("[[role]]") as never;
const _extensions: unique symbol = Symbol("[[extensions]]") as never;
const _protocol: unique symbol = Symbol("[[protocol]]") as never;
const _binaryType: unique symbol = Symbol("[[binaryType]]") as never;
const _eventLoop: unique symbol = Symbol("[[eventLoop]]") as never;
const _sendQueue: unique symbol = Symbol("[[sendQueue]]") as never;
const _queueSend: unique symbol = Symbol("[[queueSend]]") as never;
const _cancelHandle: unique symbol = Symbol("[[cancelHandle]]") as never;

// How long `close()` waits for the peer to answer the close frame. RFC 6455 section 7.1.1 lets an
// endpoint drop the connection when the closing handshake does not complete; without a bound,
// a peer that never answers leaves the socket CLOSING forever and "close" never fires.
const CLOSE_HANDSHAKE_TIMEOUT_MS = 5_000;
const _closeHandshakeTimeout: unique symbol = Symbol(
  "[[closeHandshakeTimeout]]",
) as never;

const _closeFrame: unique symbol = Symbol("[[closeFrame]]") as never;

const _idleTimeoutDuration: unique symbol = Symbol("[[idleTimeout]]") as never;
const _idleTimeoutTimeout: unique symbol = Symbol(
  "[[idleTimeoutTimeout]]",
) as never;
const _serverHandleIdleTimeout: unique symbol = Symbol(
  "[[serverHandleIdleTimeout]]",
) as never;

import { getInspectorNetwork } from "ext:deno_web/19_inspector_network.js";
const _inspectorRequestId: unique symbol = Symbol(
  "[[inspectorRequestId]]",
) as never;

// Every path that makes the socket CLOSED cancels its timers here. The idle timer is a refed
// system timer (`clearTimeout` does not know its id) and would hold the event loop until it fires;
// the closing-handshake timer is unrefed but would keep the socket reachable for its duration.
function cancelTimers(ws: WebSocket) {
  if (ws[_idleTimeoutTimeout]) {
    core.cancelTimer(ws[_idleTimeoutTimeout]);
    ws[_idleTimeoutTimeout] = undefined;
  }
  if (ws[_closeHandshakeTimeout]) {
    core.cancelTimer(ws[_closeHandshakeTimeout]);
    ws[_closeHandshakeTimeout] = undefined;
  }
}

// Resolves when `p` settles or after the closing handshake timeout. A peer that stays connected but
// stops reading leaves a frame waiting for the writer forever, and only closing the resource
// aborts it, so callers must not wait on a write without this bound. The timer is unrefed: the
// pending op keeps the event loop alive meanwhile.
function settledWithin(p: Promise<unknown> | undefined): Promise<void> {
  const { promise, resolve } = PromiseWithResolvers<void>();
  if (p === undefined) {
    resolve();
    return promise;
  }
  const timer = core.createSystemTimer(
    resolve,
    CLOSE_HANDSHAKE_TIMEOUT_MS,
    false,
  );
  const done = () => {
    core.cancelTimer(timer);
    resolve();
  };
  PromisePrototypeThen(p, done, done);
  return promise;
}

// CloseEvent defaults `code` to 0. A failed handshake, a TCP drop, or a
// protocol error is not a clean close: the standard requires 1006.
// https://websockets.spec.whatwg.org/#feedback-from-the-protocol
function abnormalCloseEvent(): CloseEvent {
  return new CloseEvent("close", {
    wasClean: false,
    code: 1006,
    reason: "",
  });
}

function emitWebSocketClosed(ws: WebSocket) {
  const ins = getInspectorNetwork();
  const requestId = ws[_inspectorRequestId];
  if (ins === null || requestId === undefined) return;
  try {
    ins.webSocketClosed({
      requestId,
      timestamp: DateNow() / 1000,
    });
  } catch {
    // never let inspector instrumentation break a real WebSocket
  }
  ws[_inspectorRequestId] = undefined;
}

// Opcodes per RFC 6455 / CDP `WebSocketFrame.opcode`:
// 1 = text, 2 = binary. Per RFC 6455 client-to-server frames are masked,
// server-to-client are not - so the `mask` flag depends on direction and
// role: a CLIENT socket masks what it sends, a SERVER socket sees masked
// frames coming in.
function emitWebSocketFrame(
  ws: WebSocket,
  eventName: "frameSent" | "frameReceived",
  opcode: number,
  payloadData: unknown,
) {
  const ins = getInspectorNetwork();
  const requestId = ws[_inspectorRequestId];
  if (ins === null || requestId === undefined) return;
  const sent = eventName === "frameSent";
  const mask = ws[_role] === SERVER ? !sent : sent;
  try {
    const params = {
      requestId,
      timestamp: DateNow() / 1000,
      response: { opcode, mask, payloadData },
    };
    if (sent) ins.webSocketFrameSent(params);
    else ins.webSocketFrameReceived(params);
  } catch {
    // never let inspector instrumentation break a real WebSocket
  }
}

// Called by ext/http's `upgradeWebSocket` after a successful handshake, so
// server-accepted sockets show up in the inspector's Network panel and
// the frame emitters in `_eventLoop` / `send` start firing for them.
// Handshake events (`willSendHandshakeRequest`, `handshakeResponseReceived`)
// are intentionally skipped here - those are client-side concepts.
function installServerInspector(ws: WebSocket, url: string) {
  const ins = getInspectorNetwork();
  if (ins === null) return;
  const requestId = ins.nextRequestId();
  ws[_inspectorRequestId] = requestId;
  try {
    ins.webSocketCreated({ requestId, url });
  } catch {
    // never let inspector instrumentation break a real WebSocket
  }
}

function emitWebSocketFrameError(ws: WebSocket, errorMessage: string) {
  const ins = getInspectorNetwork();
  const requestId = ws[_inspectorRequestId];
  if (ins === null || requestId === undefined) return;
  try {
    ins.webSocketFrameError({
      requestId,
      timestamp: DateNow() / 1000,
      errorMessage,
    });
  } catch {
    // never let inspector instrumentation break a real WebSocket
  }
}

/** The converted `WebSocketInit` dictionary. */
interface WebSocketInit {
  protocols?: string[];
  headers?: [string, string][] | Record<string, string>;
  client?: { [internalRidSymbol]?: number } | null;
  dispatcher?: unknown;
}

/** A message that `send` accepts, after conversion. */
type WebSocketData = string | BlobClass | ArrayBufferView | ArrayBuffer;

class WebSocket extends EventTarget {
  declare [_rid]: number | undefined;
  declare [_role]: number | undefined;
  declare [_readyState]: number;
  declare [_extensions]: string;
  declare [_protocol]: string | null;
  declare [_url]: string;
  declare [_binaryType]: string;
  declare [_idleTimeoutDuration]: number;
  declare [_idleTimeoutTimeout]: number | null | undefined;
  declare [_closeHandshakeTimeout]: number | null | undefined;
  declare [_sendQueue]: unknown[];
  declare [_cancelHandle]: number | undefined;
  declare [_closeFrame]: Promise<unknown> | undefined;
  declare [_inspectorRequestId]: string | undefined;

  constructor(url: string, rawInitOrProtocols?: unknown) {
    super();
    this[webidl.brand] = webidl.brand;
    this[_rid] = undefined;
    this[_role] = undefined;
    this[_readyState] = CONNECTING;
    this[_extensions] = "";
    this[_protocol] = "";
    this[_url] = "";
    this[_binaryType] = "blob";
    this[_idleTimeoutDuration] = 0;
    this[_idleTimeoutTimeout] = undefined;
    this[_closeHandshakeTimeout] = undefined;
    this[_sendQueue] = [];
    this[_cancelHandle] = undefined;
    this[_closeFrame] = undefined;

    const prefix = "Failed to construct 'WebSocket'";
    webidl.requiredArguments(arguments.length, 1, prefix);
    url = webidl.converters.USVString(url, prefix, "Argument 1");
    const initOrProtocols: string | string[] | WebSocketInit =
      webidl.converters["WebSocketInit or sequence<DOMString> or DOMString"](
        rawInitOrProtocols,
        prefix,
        "Argument 2",
      );

    let wsURL;

    try {
      wsURL = new URL(url, getLocationHref());
    } catch (e) {
      throw new DOMException((e as Error).message, "SyntaxError");
    }

    if (wsURL.protocol === "http:") {
      wsURL.protocol = "ws:";
    } else if (wsURL.protocol === "https:") {
      wsURL.protocol = "wss:";
    }

    if (wsURL.protocol !== "ws:" && wsURL.protocol !== "wss:") {
      throw new DOMException(
        `Only ws & wss schemes are allowed in a WebSocket URL: received ${wsURL.protocol}`,
        "SyntaxError",
      );
    }

    if (wsURL.hash !== "" || StringPrototypeEndsWith(wsURL.href, "#")) {
      throw new DOMException(
        "Fragments are not allowed in a WebSocket URL",
        "SyntaxError",
      );
    }

    // WHATWG WebSocket: credentials in the URL userinfo are sent as an
    // `Authorization: Basic` header during the handshake and then stripped
    // from the URL exposed via `url`. This matches browser behavior.
    let urlCredentials = null;
    if (wsURL.username !== "" || wsURL.password !== "") {
      urlCredentials = Uint8ArrayPrototypeToBase64(
        core.encode(
          `${decodeURIComponent(wsURL.username)}:${decodeURIComponent(
            wsURL.password,
          )}`,
        ),
      );
      wsURL.username = "";
      wsURL.password = "";
    }

    this[_url] = wsURL.href;
    this[_role] = CLIENT;

    let protocols;
    let headers = null;
    let clientRid = null;
    let caCerts = null;
    let unsafelyIgnoreCertificateErrors = false;

    if (typeof initOrProtocols === "string") {
      protocols = [initOrProtocols];
    } else if (ArrayIsArray(initOrProtocols)) {
      protocols = initOrProtocols;
    } else {
      protocols = initOrProtocols.protocols || [];

      if (initOrProtocols.headers !== undefined) {
        headers = headersFromHeaderList([], "request");
        fillHeaders(headers, initOrProtocols.headers);
      }

      // NOTE: non standard extension. This handles Deno.HttpClient parameter
      if (initOrProtocols.client !== undefined) {
        if (
          initOrProtocols.client !== null &&
          !ObjectPrototypeIsPrototypeOf(
            HttpClientPrototype,
            initOrProtocols.client,
          )
        ) {
          throw webidl.makeException(
            TypeError,
            "`client` must be a Deno.HttpClient",
            prefix,
            "Argument 2",
          );
        }
        clientRid = initOrProtocols.client?.[internalRidSymbol] ?? null;
      }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- a foreign undici-style dispatcher object, read by `client` and by symbol keys
      let dispatcher: any = initOrProtocols.dispatcher;
      if (
        dispatcher === undefined &&
        internals[kNodeUndiciGlobalDispatcher] !== undefined
      ) {
        dispatcher = internals[kNodeUndiciGlobalDispatcher];
      }

      if (clientRid === null && dispatcher !== undefined) {
        clientRid = dispatcher?.client?.[internalRidSymbol] ?? null;
        const dispatcherOptions = dispatcher?.[kNodeUndiciDispatcherOptions];
        if (dispatcherOptions !== undefined) {
          caCerts = dispatcherOptions.caCerts ?? null;
          unsafelyIgnoreCertificateErrors =
            dispatcherOptions.unsafelyIgnoreCertificateErrors === true;
        }
      }
    }

    // Apply URL-derived Basic credentials. An explicit `Authorization` header
    // in `init.headers` takes precedence over the URL userinfo.
    if (urlCredentials !== null) {
      if (headers === null) {
        headers = headersFromHeaderList([], "request");
      }
      if (headers.get("Authorization") === null) {
        headers.set("Authorization", `Basic ${urlCredentials}`);
      }
    }

    if (
      protocols.length !==
      SetPrototypeGetSize(
        new SafeSet(
          ArrayPrototypeMap(protocols, (p) => StringPrototypeToLowerCase(p)),
        ),
      )
    ) {
      throw new DOMException(
        "Cannot supply the same protocol multiple times",
        "SyntaxError",
      );
    }

    if (
      ArrayPrototypeSome(
        protocols,
        (protocol) =>
          RegExpPrototypeExec(HTTP_TOKEN_CODE_POINT_RE, protocol) === null,
      )
    ) {
      throw new DOMException("Invalid protocol value", "SyntaxError");
    }

    const cancelRid = op_ws_check_permission_and_cancel_handle(
      "WebSocket.abort()",
      this[_url],
      true,
    );

    this[_cancelHandle] = cancelRid;

    // Inspector: emit `Network.webSocketCreated` before initiating the
    // handshake. The op call itself reaches deep into Rust async work, so
    // we want the "we're attempting this URL" notification to fire even if
    // the handshake later fails.
    const inspectorNetwork = getInspectorNetwork();
    if (inspectorNetwork !== null) {
      const requestId = inspectorNetwork.nextRequestId();
      this[_inspectorRequestId] = requestId;
      try {
        inspectorNetwork.webSocketCreated({
          requestId,
          url: this[_url],
          // initiator is filled in by the inspector op using V8's stack.
        });
      } catch {
        // ignore
      }
      // `Network.webSocketWillSendHandshakeRequest` populates DevTools'
      // "Headers" panel for the request side. Tungstenite-generated headers
      // (Sec-WebSocket-Key, Sec-WebSocket-Version, Upgrade, Connection) are
      // produced in Rust and not visible here; we surface what JS knows -
      // user-supplied headers via `init.headers` plus the negotiated
      // Sec-WebSocket-Protocol. That's enough for the panel to show the
      // intent of the request; the response panel still gets the real
      // server-sent headers via `webSocketHandshakeResponseReceived`.
      const requestHeaders: Record<string, string> = ObjectCreate(null);
      if (headers !== null) {
        const list = headerListFromHeaders(headers);
        for (let i = 0; i < list.length; i++) {
          const { 0: rawName, 1: value } = list[i]!;
          const name = byteLowerCase(rawName);
          if (requestHeaders[name] === undefined) {
            requestHeaders[name] = value;
          } else {
            requestHeaders[name] = requestHeaders[name] + ", " + value;
          }
        }
      }
      if (protocols.length > 0) {
        requestHeaders["sec-websocket-protocol"] = ArrayPrototypeJoin(
          protocols,
          ", ",
        );
      }
      try {
        inspectorNetwork.webSocketWillSendHandshakeRequest({
          requestId,
          timestamp: DateNow() / 1000,
          wallTime: DateNow() / 1000,
          request: {
            headers: requestHeaders,
          },
        });
      } catch {
        // ignore
      }
    }

    PromisePrototypeThen(
      op_ws_create(
        "new WebSocket()",
        wsURL.href,
        ArrayPrototypeJoin(protocols, ", "),
        cancelRid,
        headers ? headerListFromHeaders(headers) : null,
        caCerts,
        unsafelyIgnoreCertificateErrors,
        clientRid,
      ),
      (create) => {
        this[_rid] = create.rid;
        this[_extensions] = create.extensions;
        this[_protocol] = create.protocol;

        // Inspector: emit `Network.webSocketHandshakeResponseReceived` with
        // the real upgrade response (status, statusText, headers) returned
        // by the Rust op.
        const reqId = this[_inspectorRequestId];
        if (reqId !== undefined) {
          const ins = getInspectorNetwork();
          if (ins !== null) {
            const responseHeaders: Record<string, string> = {
              __proto__: null,
            } as unknown as Record<string, string>;
            for (let i = 0; i < create.headers.length; i++) {
              const name = byteLowerCase(create.headers[i][0]);
              const value = create.headers[i][1];
              if (responseHeaders[name] === undefined) {
                responseHeaders[name] = value;
              } else {
                // Connection, Upgrade etc. shouldn't repeat, but be defensive.
                responseHeaders[name] = responseHeaders[name] + ", " + value;
              }
            }
            try {
              ins.webSocketHandshakeResponseReceived({
                requestId: reqId,
                timestamp: DateNow() / 1000,
                response: {
                  status: create.status,
                  statusText: create.statusText,
                  headers: responseHeaders,
                },
              });
            } catch {
              // ignore
            }
          }
        }

        if (this[_readyState] === CLOSING) {
          PromisePrototypeThen(settledWithin(op_ws_close(this[_rid])), () => {
            this[_readyState] = CLOSED;

            const errEvent = new ErrorEvent("error");
            this.dispatchEvent(errEvent);

            emitWebSocketClosed(this);
            const event = abnormalCloseEvent();
            this.dispatchEvent(event);
            core.tryClose(this[_rid]!);
          });
        } else {
          this[_readyState] = OPEN;
          const event = new Event("open");
          this.dispatchEvent(event);

          this[_eventLoop]();
        }
      },
      (err) => {
        this[_readyState] = CLOSED;

        const errorEv = new ErrorEvent("error", {
          error: err,
          message: ErrorPrototypeToString(err),
        });
        this.dispatchEvent(errorEv);

        if (this[_cancelHandle]) {
          core.tryClose(this[_cancelHandle]);

          this[_cancelHandle] = undefined;
        }

        emitWebSocketClosed(this);
        const closeEv = abnormalCloseEvent();
        this.dispatchEvent(closeEv);
      },
    );
  }

  get readyState() {
    webidl.assertBranded(this, WebSocketPrototype);
    return this[_readyState];
  }

  get CONNECTING() {
    webidl.assertBranded(this, WebSocketPrototype);
    return CONNECTING;
  }
  get OPEN() {
    webidl.assertBranded(this, WebSocketPrototype);
    return OPEN;
  }
  get CLOSING() {
    webidl.assertBranded(this, WebSocketPrototype);
    return CLOSING;
  }
  get CLOSED() {
    webidl.assertBranded(this, WebSocketPrototype);
    return CLOSED;
  }

  get extensions() {
    webidl.assertBranded(this, WebSocketPrototype);
    return this[_extensions];
  }

  get protocol() {
    webidl.assertBranded(this, WebSocketPrototype);
    return this[_protocol];
  }

  get url() {
    webidl.assertBranded(this, WebSocketPrototype);
    return this[_url];
  }

  get binaryType() {
    webidl.assertBranded(this, WebSocketPrototype);
    return this[_binaryType];
  }
  set binaryType(value) {
    webidl.assertBranded(this, WebSocketPrototype);
    value = webidl.converters.DOMString(
      value,
      "Failed to set 'binaryType' on 'WebSocket'",
    );
    if (value === "blob" || value === "arraybuffer") {
      this[_binaryType] = value;
    }
  }

  get bufferedAmount() {
    webidl.assertBranded(this, WebSocketPrototype);
    if (this[_readyState] === OPEN) {
      return op_ws_get_buffered_amount(this[_rid]);
    } else {
      return 0;
    }
  }

  send(rawData: unknown) {
    webidl.assertBranded(this, WebSocketPrototype);
    const prefix = "Failed to execute 'send' on 'WebSocket'";

    webidl.requiredArguments(arguments.length, 1, prefix);
    const data: WebSocketData = webidl.converters.WebSocketSend(
      rawData,
      prefix,
      "Argument 1",
    );

    if (this[_readyState] === CONNECTING) {
      throw new DOMException("'readyState' not OPEN", "InvalidStateError");
    }

    if (this[_readyState] !== OPEN) {
      return;
    }

    if (this[_sendQueue].length === 0) {
      // Fast path if the send queue is empty, for example when only synchronous
      // data is being sent.
      if (ArrayBufferIsView(data)) {
        op_ws_send_binary(this[_rid], data);
        emitWebSocketFrame(this, "frameSent", 2, data);
      } else if (isArrayBuffer(data)) {
        op_ws_send_binary_ab(this[_rid], data);
        emitWebSocketFrame(this, "frameSent", 2, data);
      } else if (ObjectPrototypeIsPrototypeOf(BlobPrototype, data)) {
        this[_queueSend](data);
      } else {
        const string = String(data);
        op_ws_send_text(this[_rid], string);
        emitWebSocketFrame(this, "frameSent", 1, string);
      }
    } else {
      // Slower path if the send queue is not empty, for example when sending
      // asynchronous data like a Blob.
      this[_queueSend](data);
    }
  }

  close(
    code: number | undefined = undefined,
    reason: string | undefined = undefined,
  ) {
    webidl.assertBranded(this, WebSocketPrototype);
    const prefix = "Failed to execute 'close' on 'WebSocket'";

    if (code !== undefined) {
      code = webidl.converters["unsigned short"](code, prefix, "Argument 1", {
        clamp: true,
      });
    }

    if (reason !== undefined) {
      reason = webidl.converters.USVString(reason, prefix, "Argument 2");
    }

    if (this[_role] === CLIENT) {
      if (
        code !== undefined &&
        !(code === 1000 || (3000 <= code && code < 5000))
      ) {
        throw new DOMException(
          `The close code must be either 1000 or in the range of 3000 to 4999: received ${code}`,
          "InvalidAccessError",
        );
      }
    }

    if (
      reason !== undefined &&
      TypedArrayPrototypeGetByteLength(core.encode(reason)) > 123
    ) {
      throw new DOMException(
        "The close reason may not be longer than 123 bytes",
        "SyntaxError",
      );
    }

    if (this[_cancelHandle]) {
      // Cancel ongoing handshake.
      core.tryClose(this[_cancelHandle]);

      this[_cancelHandle] = undefined;
    }

    if (this[_readyState] === CONNECTING) {
      this[_readyState] = CLOSING;
    } else if (this[_readyState] === OPEN) {
      this[_readyState] = CLOSING;
      this[_closeHandshakeTimeout] = core.createSystemTimer(
        () => {
          this[_closeHandshakeTimeout] = undefined;
          if (this[_readyState] !== CLOSING) return;
          this[_readyState] = CLOSED;
          cancelTimers(this);

          emitWebSocketClosed(this);
          const closeEv = new CloseEvent("close", {
            wasClean: false,
            code: 1006,
          });
          this.dispatchEvent(closeEv);
          core.tryClose(this[_rid]!);
        },
        CLOSE_HANDSHAKE_TIMEOUT_MS,
        // Unrefed: the pending `op_ws_next_event` keeps the event loop alive while CLOSING, and
        // a refed timer would delay exit on paths that reach CLOSED without a close frame.
        false,
      );

      const closeFrame = op_ws_close(this[_rid], code, reason);
      this[_closeFrame] = closeFrame;
      PromisePrototypeCatch(closeFrame, (err) => {
        if (this[_readyState] === CLOSED) return;
        this[_readyState] = CLOSED;
        cancelTimers(this);

        const errorEv = new ErrorEvent("error", {
          error: err,
          message: ErrorPrototypeToString(err),
        });
        this.dispatchEvent(errorEv);

        emitWebSocketClosed(this);
        const closeEv = abnormalCloseEvent();
        this.dispatchEvent(closeEv);
        core.tryClose(this[_rid]!);
      });
    }
  }

  async [_eventLoop]() {
    const rid = this[_rid]!;
    while (this[_readyState] !== CLOSED) {
      const kind = await op_ws_next_event(rid);
      // The closing handshake timed out and the socket was already closed.
      if (this[_readyState] === CLOSED) break;
      /* close the connection if read was cancelled, and we didn't get a close frame */
      if (this[_readyState] == CLOSING && kind <= 3 && this[_role] !== CLIENT) {
        this[_readyState] = CLOSED;
        cancelTimers(this);

        emitWebSocketClosed(this);
        const event = abnormalCloseEvent();
        this.dispatchEvent(event);
        await settledWithin(this[_closeFrame]);
        core.tryClose(rid);
        break;
      }

      switch (kind) {
        case 0: {
          /* string */
          const data = op_ws_get_buffer_as_string(rid);
          if (data === undefined) {
            break;
          }

          this[_serverHandleIdleTimeout]();
          emitWebSocketFrame(this, "frameReceived", 1, data);
          const event = new MessageEvent("message", {
            data,
            origin: this[_url],
          });
          setIsTrusted(event, true);
          dispatch(this, event);
          break;
        }
        case 1: {
          /* binary */
          const d = op_ws_get_buffer(rid);
          if (d == undefined) {
            break;
          }

          this[_serverHandleIdleTimeout]();
          const buffer = TypedArrayPrototypeGetBuffer(d) as ArrayBuffer;
          emitWebSocketFrame(this, "frameReceived", 2, buffer);
          let data;
          if (this.binaryType === "blob") {
            data = new Blob([buffer]);
          } else {
            data = buffer;
          }

          const event = new MessageEvent("message", {
            data,
            origin: this[_url],
          });
          setIsTrusted(event, true);
          dispatch(this, event);
          break;
        }
        case 2: {
          /* pong */
          this[_serverHandleIdleTimeout]();
          break;
        }
        case 3: {
          /* error */
          this[_readyState] = CLOSED;
          cancelTimers(this);

          const message = op_ws_get_error(rid);
          emitWebSocketFrameError(this, message);
          const error = new Error(message);
          const errorEv = new ErrorEvent("error", {
            error,
            message,
          });
          this.dispatchEvent(errorEv);

          emitWebSocketClosed(this);
          const closeEv = abnormalCloseEvent();
          this.dispatchEvent(closeEv);
          core.tryClose(rid);
          break;
        }
        default: {
          /* close */
          const code = kind;
          const reason = code == 1005 ? "" : op_ws_get_error(rid);
          const prevState = this[_readyState];
          this[_readyState] = CLOSED;
          cancelTimers(this);

          if (prevState === OPEN) {
            await settledWithin(op_ws_close(rid, code, reason));
          }

          emitWebSocketClosed(this);
          const event = new CloseEvent("close", {
            wasClean: true,
            code: code,
            reason,
          });
          this.dispatchEvent(event);
          if (prevState !== OPEN) await settledWithin(this[_closeFrame]);
          core.tryClose(rid);
          break;
        }
      }
    }
  }

  async [_queueSend](data: WebSocketData) {
    const queue = this[_sendQueue];

    ArrayPrototypePush(queue, data);

    if (queue.length > 1) {
      // There is already a send in progress, so we just push to the queue
      // and let that task handle sending of this data.
      return;
    }

    while (queue.length > 0) {
      const data = queue[0] as WebSocketData;
      if (ArrayBufferIsView(data)) {
        op_ws_send_binary(this[_rid], data);
        emitWebSocketFrame(this, "frameSent", 2, data);
      } else if (isArrayBuffer(data)) {
        op_ws_send_binary_ab(this[_rid], data);
        emitWebSocketFrame(this, "frameSent", 2, data);
      } else if (ObjectPrototypeIsPrototypeOf(BlobPrototype, data)) {
        // eslint-disable-next-line deno-internal/prefer-primordials -- Blob/BlobReference method of this runtime, not an intrinsic; the rule matches by name
        const ab = await (data as BlobClass).slice().arrayBuffer();
        op_ws_send_binary_ab(this[_rid], ab);
        emitWebSocketFrame(this, "frameSent", 2, ab);
      } else {
        const string = String(data);
        op_ws_send_text(this[_rid], string);
        emitWebSocketFrame(this, "frameSent", 1, string);
      }
      ArrayPrototypeShift(queue);
    }
  }

  [_serverHandleIdleTimeout]() {
    if (this[_idleTimeoutDuration]) {
      if (this[_idleTimeoutTimeout]) {
        core.cancelTimer(this[_idleTimeoutTimeout]);
      }
      this[_idleTimeoutTimeout] = core.createSystemTimer(
        () => {
          if (this[_readyState] === OPEN) {
            // Not awaited: a ping stuck behind the writer must not delay the idle close.
            PromisePrototypeCatch(op_ws_send_ping(this[_rid]), () => {});
            this[_idleTimeoutTimeout] = core.createSystemTimer(
              async () => {
                if (this[_readyState] === OPEN) {
                  this[_readyState] = CLOSING;
                  const reason = "No response from ping frame.";
                  await settledWithin(op_ws_close(this[_rid], 1001, reason));
                  // The event loop may have closed the socket while the close frame was written
                  // (the peer's close frame, a message in CLOSING, an error) and dispatched "close".
                  if (this[_readyState] !== CLOSING) return;
                  this[_readyState] = CLOSED;

                  const errEvent = new ErrorEvent("error", {
                    message: reason,
                  });
                  this.dispatchEvent(errEvent);

                  emitWebSocketClosed(this);
                  const event = new CloseEvent("close", {
                    wasClean: false,
                    code: 1001,
                    reason,
                  });
                  this.dispatchEvent(event);
                  core.tryClose(this[_rid]!);
                } else {
                  if (this[_idleTimeoutTimeout]) {
                    core.cancelTimer(this[_idleTimeoutTimeout]);
                  }
                }
              },
              (this[_idleTimeoutDuration] / 2) * 1000,
              true,
            );
          } else {
            if (this[_idleTimeoutTimeout]) {
              core.cancelTimer(this[_idleTimeoutTimeout]);
            }
          }
        },
        (this[_idleTimeoutDuration] / 2) * 1000,
        true,
      );
    }
  }

  [SymbolFor("Deno.privateCustomInspect")](
    inspect: (value: unknown, options?: unknown) => string,
    inspectOptions: unknown,
  ) {
    return inspect(
      createFilteredInspectProxy({
        object: this,
        evaluate: ObjectPrototypeIsPrototypeOf(WebSocketPrototype, this),
        keys: [
          "url",
          "readyState",
          "extensions",
          "protocol",
          "binaryType",
          "bufferedAmount",
          "onmessage",
          "onerror",
          "onclose",
          "onopen",
        ],
      }),
      inspectOptions,
    );
  }
}

ObjectDefineProperties(WebSocket, {
  CONNECTING: {
    __proto__: null,
    value: 0,
  },
  OPEN: {
    __proto__: null,
    value: 1,
  },
  CLOSING: {
    __proto__: null,
    value: 2,
  },
  CLOSED: {
    __proto__: null,
    value: 3,
  },
});

defineEventHandler(WebSocket.prototype, "message");
defineEventHandler(WebSocket.prototype, "error");
defineEventHandler(WebSocket.prototype, "close");
defineEventHandler(WebSocket.prototype, "open");

webidl.configureInterface(WebSocket);
const WebSocketPrototype = WebSocket.prototype;

function createWebSocketBranded() {
  const socket = webidl.createBranded(WebSocket);
  socket[_rid] = undefined;
  socket[_role] = undefined;
  socket[_readyState] = CONNECTING;
  socket[_extensions] = "";
  socket[_protocol] = "";
  socket[_url] = "";
  // We use ArrayBuffer for server websockets for backwards compatibility
  // and performance reasons.
  //
  // https://github.com/denoland/deno/issues/15340#issuecomment-1872353134
  socket[_binaryType] = "arraybuffer";
  socket[_idleTimeoutDuration] = 0;
  socket[_idleTimeoutTimeout] = undefined;
  socket[_closeHandshakeTimeout] = undefined;
  socket[_sendQueue] = [];
  return socket;
}

export {
  _eventLoop,
  _idleTimeoutDuration,
  _idleTimeoutTimeout,
  _protocol,
  _readyState,
  _rid,
  _role,
  _serverHandleIdleTimeout,
  CLIENT,
  createWebSocketBranded,
  emitWebSocketClosed,
  installServerInspector,
  SERVER,
  WebSocket,
};
