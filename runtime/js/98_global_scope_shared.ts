// Copyright 2018-2026 the Deno authors. MIT license.

// @ts-nocheck: not type checked yet
import { core, internals, primordials } from "ext:core/mod.js";
const { Symbol } = primordials;

import * as event from "ext:deno_web/02_event.js";
import * as base64Mod from "ext:deno_web/05_base64.js";
import * as encodingMod from "ext:deno_web/08_text_encoding.js";
// console is installed eagerly (its impl is a thin cppgc port) so the global
// stays a writable, identity-stable instance: `wrapConsole` (--inspect) patches
// the same object the program sees, and the serve-worker path in 99_main.js can
// reassign `console` to add a per-worker log prefix.
import * as console from "ext:deno_web/01_console.js";
import * as worker from "ext:runtime/11_workers.js";
import * as performance from "ext:deno_web/15_performance.js";
// `internals.kKeyObject` brands WebCrypto CryptoKeys (`00_crypto.js` below
// reads it for `Crypto.registerSymbols`). It used to be defined by
// ext:deno_node/internal/crypto/constants.ts; without deno_node just mint it
// here.
internals.kKeyObject = Symbol("kKeyObject");
// crypto is installed eagerly: evaluating 00_crypto.js at startup runs its
// `registerCloneableResource("CryptoKey", ...)` side effect, which workers need
// to deserialize a CryptoKey transferred via postMessage/workerData. The impl
// is a thin cppgc port, so eager eval is cheap. `crypto.getCryptoSingleton()` itself is a
// getter that mints the cppgc Crypto instance lazily (see propGetterOnly below).
const crypto = core.loadExtScript<
  typeof import("ext:deno_crypto/00_crypto.js")
>(
  "ext:deno_crypto/00_crypto.js",
);
import * as url from "ext:deno_web/00_url.js";
import * as urlPatternMod from "ext:deno_web/01_urlpattern.js";
import * as headersMod from "ext:deno_fetch/20_headers.js";
import * as streamsMod from "ext:deno_web/06_streams.js";
import * as compressionMod from "ext:deno_web/14_compression.js";
import * as requestMod from "ext:deno_fetch/23_request.js";
import * as responseMod from "ext:deno_fetch/23_response.js";
import * as fetchMod from "ext:deno_fetch/26_fetch.js";
import * as eventSourceMod from "ext:deno_fetch/27_eventsource.js";
import * as fileReaderMod from "ext:deno_web/10_filereader.js";
import * as broadcastChannelMod from "ext:deno_web/01_broadcast_channel.js";
import * as file from "ext:deno_web/09_file.js";
import * as formDataMod from "ext:deno_fetch/21_formdata.js";
import * as messagePort from "ext:deno_web/13_message_port.js";
import * as webidl from "ext:deno_webidl/00_webidl.js";
import {
  DOMException,
  QuotaExceededError,
} from "ext:deno_web/01_dom_exception.js";
import * as abortSignal from "ext:deno_web/03_abort_signal.js";
import * as locksMod from "ext:deno_web/locks.js";
// Global timers are the web implementation (ext:deno_web/02_timers.js); they
// used to be lazily loaded from node:timers.
import * as timers from "ext:deno_web/02_timers.js";
import { unstableIds } from "ext:runtime/90_deno_ns.js";

import * as imageDataMod from "ext:deno_web/16_image_data.js";
import * as geometry from "ext:deno_web/17_geometry.js";
import * as webSocketMod from "ext:deno_websocket/01_websocket.js";
import * as webSocketStreamMod from "ext:deno_websocket/02_websocketstream.js";
import * as webTransportMod from "ext:deno_web/webtransport.js";

// https://developer.mozilla.org/en-US/docs/Web/API/WindowOrWorkerGlobalScope
const windowOrWorkerGlobalScope = {
  AbortController: core.propNonEnumerable(abortSignal.AbortController),
  AbortSignal: core.propNonEnumerable(abortSignal.AbortSignal),
  Blob: core.propNonEnumerable(file.Blob),
  BroadcastChannel: core.propNonEnumerable(
    broadcastChannelMod.BroadcastChannel,
  ),
  ByteLengthQueuingStrategy: core.propNonEnumerable(
    streamsMod.ByteLengthQueuingStrategy,
  ),
  CloseEvent: core.propNonEnumerable(event.CloseEvent),
  CompressionStream: core.propNonEnumerable(compressionMod.CompressionStream),
  CountQueuingStrategy: core.propNonEnumerable(streamsMod.CountQueuingStrategy),
  CryptoKey: core.propNonEnumerable(crypto.CryptoKey),
  CustomEvent: core.propNonEnumerable(event.CustomEvent),
  DecompressionStream: core.propNonEnumerable(
    compressionMod.DecompressionStream,
  ),
  DOMException: core.propNonEnumerable(DOMException),
  QuotaExceededError: core.propNonEnumerable(QuotaExceededError),
  DOMMatrix: core.propNonEnumerable(geometry.DOMMatrix),
  DOMMatrixReadOnly: core.propNonEnumerable(geometry.DOMMatrixReadOnly),
  DOMPoint: core.propNonEnumerable(geometry.DOMPoint),
  DOMPointReadOnly: core.propNonEnumerable(geometry.DOMPointReadOnly),
  DOMQuad: core.propNonEnumerable(geometry.DOMQuad),
  DOMRect: core.propNonEnumerable(geometry.DOMRect),
  DOMRectReadOnly: core.propNonEnumerable(geometry.DOMRectReadOnly),
  ErrorEvent: core.propNonEnumerable(event.ErrorEvent),
  Event: core.propNonEnumerable(event.Event),
  EventTarget: core.propNonEnumerable(event.EventTarget),
  File: core.propNonEnumerable(file.File),
  FileReader: core.propNonEnumerable(fileReaderMod.FileReader),
  FormData: core.propNonEnumerable(formDataMod.FormData),
  Headers: core.propNonEnumerable(headersMod.Headers),
  ImageData: core.propNonEnumerable(imageDataMod.ImageData),
  MessageEvent: core.propNonEnumerable(event.MessageEvent),
  Performance: core.propNonEnumerable(performance.Performance),
  PerformanceEntry: core.propNonEnumerable(performance.PerformanceEntry),
  PerformanceMark: core.propNonEnumerable(performance.PerformanceMark),
  PerformanceMeasure: core.propNonEnumerable(performance.PerformanceMeasure),
  PerformanceObserver: core.propNonEnumerable(performance.PerformanceObserver),
  PerformanceObserverEntryList: core.propNonEnumerable(
    performance.PerformanceObserverEntryList,
  ),
  PromiseRejectionEvent: core.propNonEnumerable(event.PromiseRejectionEvent),
  ProgressEvent: core.propNonEnumerable(event.ProgressEvent),
  ReadableStream: core.propNonEnumerable(streamsMod.ReadableStream),
  ReadableStreamDefaultReader: core.propNonEnumerable(
    streamsMod.ReadableStreamDefaultReader,
  ),
  Request: core.propNonEnumerable(requestMod.Request),
  Response: core.propNonEnumerable(responseMod.Response),
  TextDecoder: core.propNonEnumerable(encodingMod.TextDecoder),
  TextEncoder: core.propNonEnumerable(encodingMod.TextEncoder),
  TextDecoderStream: core.propNonEnumerable(encodingMod.TextDecoderStream),
  TextEncoderStream: core.propNonEnumerable(encodingMod.TextEncoderStream),
  TransformStream: core.propNonEnumerable(streamsMod.TransformStream),
  URL: core.propNonEnumerable(url.URL),
  URLPattern: core.propNonEnumerable(urlPatternMod.URLPattern),
  URLSearchParams: core.propNonEnumerable(url.URLSearchParams),
  WebSocket: core.propNonEnumerable(webSocketMod.WebSocket),
  MessageChannel: core.propNonEnumerable(messagePort.MessageChannel),
  MessagePort: core.propNonEnumerable(messagePort.MessagePort),
  Worker: core.propNonEnumerable(worker.Worker),
  WritableStream: core.propNonEnumerable(streamsMod.WritableStream),
  WritableStreamDefaultWriter: core.propNonEnumerable(
    streamsMod.WritableStreamDefaultWriter,
  ),
  WritableStreamDefaultController: core.propNonEnumerable(
    streamsMod.WritableStreamDefaultController,
  ),
  ReadableByteStreamController: core.propNonEnumerable(
    streamsMod.ReadableByteStreamController,
  ),
  ReadableStreamBYOBReader: core.propNonEnumerable(
    streamsMod.ReadableStreamBYOBReader,
  ),
  ReadableStreamBYOBRequest: core.propNonEnumerable(
    streamsMod.ReadableStreamBYOBRequest,
  ),
  ReadableStreamDefaultController: core.propNonEnumerable(
    streamsMod.ReadableStreamDefaultController,
  ),
  TransformStreamDefaultController: core.propNonEnumerable(
    streamsMod.TransformStreamDefaultController,
  ),
  atob: core.propWritable(base64Mod.atob),
  btoa: core.propWritable(base64Mod.btoa),
  clearInterval: core.propWritable(timers.clearInterval),
  clearTimeout: core.propWritable(timers.clearTimeout),
  console: core.propNonEnumerable(
    new console.Console((msg, level) => core.print(msg, level > 1)),
  ),
  crypto: core.propGetterOnly(() => crypto.getCryptoSingleton()),
  Crypto: core.propNonEnumerable(crypto.Crypto),
  SubtleCrypto: core.propNonEnumerable(crypto.SubtleCrypto),
  fetch: core.propWritable(fetchMod.fetch),
  EventSource: core.propWritable(eventSourceMod.EventSource),
  performance: core.propWritable(performance.performance),
  reportError: core.propWritable(event.reportError),
  setInterval: core.propWritable(timers.setInterval),
  setTimeout: core.propWritable(timers.setTimeout),
  structuredClone: core.propWritable(messagePort.structuredClone),
  // Branding as a WebIDL object
  [webidl.brand]: core.propNonEnumerable(webidl.brand),

  Lock: core.propNonEnumerable(locksMod.Lock),
  LockManager: core.propNonEnumerable(locksMod.LockManager),
};

const unstableForWindowOrWorkerGlobalScope = { __proto__: null };
unstableForWindowOrWorkerGlobalScope[unstableIds.net] = {
  WebSocketStream: core.propNonEnumerable(webSocketStreamMod.WebSocketStream),
  WebSocketError: core.propNonEnumerable(webSocketStreamMod.WebSocketError),
  WebTransport: core.propNonEnumerable(webTransportMod.WebTransport),
  WebTransportBidirectionalStream: core.propNonEnumerable(
    webTransportMod.WebTransportBidirectionalStream,
  ),
  WebTransportDatagramDuplexStream: core.propNonEnumerable(
    webTransportMod.WebTransportDatagramDuplexStream,
  ),
  WebTransportReceiveStream: core.propNonEnumerable(
    webTransportMod.WebTransportReceiveStream,
  ),
  WebTransportSendGroup: core.propNonEnumerable(
    webTransportMod.WebTransportSendGroup,
  ),
  WebTransportSendStream: core.propNonEnumerable(
    webTransportMod.WebTransportSendStream,
  ),
  WebTransportError: core.propNonEnumerable(webTransportMod.WebTransportError),
};

import * as css from "ext:deno_web/18_css_stylesheet.js";
unstableForWindowOrWorkerGlobalScope[unstableIds.rawImports] = {
  CSSRule: core.propNonEnumerable(css.CSSRule),
  CSSStyleSheet: core.propNonEnumerable(css.CSSStyleSheet),
};

export { unstableForWindowOrWorkerGlobalScope, windowOrWorkerGlobalScope };
