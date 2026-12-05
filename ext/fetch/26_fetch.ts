// Copyright 2018-2026 the Deno authors. MIT license.

import { core, primordials } from "ext:core/mod.js";
import {
  op_encoding_decode_single,
  op_fetch,
  op_fetch_send,
  op_pipe,
  op_wasm_streaming_set_url,
} from "ext:core/ops";
const {
  ObjectCreate,
  ArrayPrototypePush,
  ArrayPrototypeSplice,
  ArrayPrototypeFilter,
  ArrayPrototypeIncludes,
  ArrayPrototypeSome,
  DateNow,
  Error,
  ObjectPrototypeIsPrototypeOf,
  Promise,
  PromisePrototypeThen,
  PromisePrototypeCatch,
  SafeArrayIterator,
  SafePromisePrototypeFinally,
  String,
  StringPrototypeIndexOf,
  StringPrototypeSlice,
  StringPrototypeSplit,
  StringPrototypeStartsWith,
  StringPrototypeToLowerCase,
  StringPrototypeTrim,
  TypeError,
  TypedArrayPrototypeGetByteLength,
  TypedArrayPrototypeGetSymbolToStringTag,
} = primordials;

import * as webidl from "ext:deno_webidl/00_webidl.js";
import { byteLowerCase } from "ext:deno_web/00_infra.js";
import {
  acquireReadableStreamDefaultReader,
  errorReadableStream,
  getReadableStreamResourceBacking,
  getReadableStreamStoredError,
  ReadableStream,
  readableStreamClose,
  readableStreamDefaultReaderRead,
  readableStreamDisturb,
  readableStreamError,
  readableStreamForRid,
  ReadableStreamPrototype,
  readableStreamReaderGenericCancel,
  readableStreamReaderGenericRelease,
  releaseReadableStreamResourceBacking,
  resourceForReadableStream,
} from "ext:deno_web/06_streams.js";
import { extractBody, InnerBody } from "ext:deno_fetch/22_body.js";
import type { ReadableStream as ReadableStreamClass } from "ext:deno_web/06_streams.js";
import type { Response as ResponseClass } from "ext:deno_fetch/23_response.js";
import {
  processUrlList,
  Request,
  toInnerRequest,
} from "ext:deno_fetch/23_request.js";
import type { RequestInfo, RequestInit } from "ext:deno_fetch/23_request.js";
import {
  abortedNetworkError,
  fromInnerResponse,
  networkError,
  nullBodyStatus,
  redirectStatus,
  toInnerResponse,
} from "ext:deno_fetch/23_response.js";
import * as abortSignal from "ext:deno_web/03_abort_signal.js";

const REQUEST_BODY_HEADER_NAMES = [
  "content-encoding",
  "content-language",
  "content-location",
  "content-type",
];

const REDIRECT_SENSITIVE_HEADER_NAMES = [
  "authorization",
  "proxy-authorization",
  "cookie",
];

// https://fetch.spec.whatwg.org/#bad-port
// "bad ports" that fetch must block before any network I/O occurs. Keys are
// the (leading-zero-free) port strings produced by `URL.prototype.port`, so a
// lookup is a single `BAD_PORTS[url.port]` with no parsing. `__proto__: null`
// keeps the lookup safe from prototype pollution.
// (`null` is the `__proto__` entry.)
const BAD_PORTS: Record<string, boolean | null | undefined> = {
  __proto__: null,
  "0": true, // (port 0)
  "1": true, // tcpmux
  "7": true, // echo
  "9": true, // discard
  "11": true, // systat
  "13": true, // daytime
  "15": true, // netstat
  "17": true, // qotd
  "19": true, // chargen
  "20": true, // ftp-data
  "21": true, // ftp
  "22": true, // ssh
  "23": true, // telnet
  "25": true, // smtp
  "37": true, // time
  "42": true, // name
  "43": true, // nicname
  "53": true, // domain
  "69": true, // tftp
  "77": true, // priv-rjs
  "79": true, // finger
  "87": true, // ttylink
  "95": true, // supdup
  "101": true, // hostname
  "102": true, // iso-tsap
  "103": true, // gppitnp
  "104": true, // acr-nema
  "109": true, // pop2
  "110": true, // pop3
  "111": true, // sunrpc
  "113": true, // auth
  "115": true, // sftp
  "117": true, // uucp-path
  "119": true, // nntp
  "123": true, // ntp
  "135": true, // loc-srv / epmap
  "137": true, // netbios-ns
  "139": true, // netbios-ssn
  "143": true, // imap2
  "161": true, // snmp
  "179": true, // bgp
  "389": true, // ldap
  "427": true, // svrloc
  "465": true, // submissions
  "512": true, // exec
  "513": true, // login
  "514": true, // shell
  "515": true, // printer
  "526": true, // tempo
  "530": true, // courier
  "531": true, // chat
  "532": true, // netnews
  "540": true, // uucp
  "548": true, // afp
  "554": true, // rtsp
  "556": true, // remotefs
  "563": true, // nntp+ssl
  "587": true, // submission
  "601": true, // syslog-conn
  "636": true, // ldap+ssl
  "989": true, // ftps-data
  "990": true, // ftps
  "993": true, // imap+ssl
  "995": true, // pop3+ssl
  "1719": true, // h323gatestat
  "1720": true, // h323hostcall
  "1723": true, // pptp
  "2049": true, // nfs
  "3659": true, // apple-sasl
  "4045": true, // lockd
  "4190": true, // sieve
  "5060": true, // sip
  "5061": true, // sips
  "6000": true, // x11
  "6566": true, // sane-port
  "6665": true, // ircu
  "6666": true, // ircu
  "6667": true, // ircu
  "6668": true, // ircu
  "6669": true, // ircu
  "6679": true, // osaut
  "6697": true, // ircs-u
  "10080": true, // amanda
};

import { getInspectorNetwork } from "ext:deno_web/19_inspector_network.js";

type InnerRequest = ReturnType<typeof toInnerRequest>;
type InnerResponse = ReturnType<typeof networkError>;
type HeaderList = [string, string][];

// Shapes of the `ToV8` structs returned by `op_fetch` and `op_fetch_send`
// (`FetchReturn` and `FetchResponse` in ext/fetch/lib.rs), which the generated
// op types leave as `unknown`.
interface FetchStarted {
  requestRid: number;
  cancelHandleRid: number | null;
}

interface FetchSendResult {
  status: number;
  statusText: string;
  headers: HeaderList;
  url: string;
  responseRid: number;
  contentLength: number | null;
  bodyDecoded: boolean;
  error: [string, string] | null;
}
type InspectorNetwork = NonNullable<ReturnType<typeof getInspectorNetwork>>;

// The abort signal that cancels a fetch; its listeners are managed through the
// `abortSignal.add` / `abortSignal.remove` symbols.
interface Terminator {
  readonly aborted: boolean;
  readonly reason: unknown;
  [abortSignal.add](algorithm: () => void): void;
  [abortSignal.remove](algorithm: () => void): void;
}

// Redirect hops share this context, see `failFetchForInspector`.
interface InspectorCtx {
  requestId: string;
  redirectResponse: object | null;
  finished: boolean;
}

interface ByteStreamController {
  close(): void;
  readonly byobRequest: { respond(bytesWritten: number): void } | null;
  enqueue(chunk: unknown): void;
  error(error: unknown): void;
}

// Inspector emission is purely observational - if anything goes wrong
// (inspector detached mid-flight, payload validation in
// `op_inspector_emit_network_event`, etc.) we never want it to surface
// as a fetch error to user code. Centralized so the call sites stay
// straight-line.
function safeEmit<P>(fn: (params: P) => void, params: P) {
  try {
    fn(params);
  } catch {
    // swallow
  }
}

// Redirect hops share this context so failures unwinding through earlier hops
// cannot emit a second terminal event for the same logical request.
function failFetchForInspector(
  ins: InspectorNetwork | null,
  ctx: InspectorCtx | null,
  err: unknown,
  canceled = false,
) {
  if (ctx === null || ctx.finished) return;
  ctx.finished = true;
  let errorText = "Fetch failed";
  try {
    const message = (err as { message?: unknown } | null)?.message;
    errorText = err && message ? String(message) : String(err);
  } catch {
    // An arbitrary cancellation/abort reason may throw when stringified.
  }
  // A non-null `ctx` implies an attached inspector (see `mainFetch`).
  safeEmit(ins!.loadingFailed, {
    requestId: ctx.requestId,
    timestamp: DateNow() / 1000,
    type: "Fetch",
    errorText,
    ...(canceled ? { canceled: true } : {}),
  });
}

function finishFetchForInspector(
  ins: InspectorNetwork | null,
  ctx: InspectorCtx | null,
  encodedDataLength: number,
) {
  if (ctx === null || ctx.finished) return;
  ctx.finished = true;
  safeEmit(ins!.loadingFinished, {
    requestId: ctx.requestId,
    timestamp: DateNow() / 1000,
    encodedDataLength,
  });
}

// Join repeated header values according to Chrome DevTools conventions:
// cookies use `; `, set-cookie uses `\n`, everything else uses `, `.
//
// Response header names are typically lowercased on the wire by hyper, but
// CDP / Node frontends conventionally key `Set-Cookie` with its canonical
// case (the test suite asserts `headers['Set-Cookie']`). Apply a small
// canonicalization for the names that conventionally carry case.
function joinHeaderValuesForCdp(
  headerList: HeaderList,
  lowerCaseNames: boolean,
) {
  const out: Record<string, string> = ObjectCreate(null);
  for (let i = 0; i < headerList.length; i++) {
    const header = headerList[i]!;
    const rawName = header[0];
    const value = String(header[1]);
    const lower = byteLowerCase(rawName);
    let name: string;
    if (lowerCaseNames) {
      name = lower;
    } else if (lower === "set-cookie") {
      name = "Set-Cookie";
    } else {
      name = rawName;
    }
    let separator: string;
    if (lower === "cookie") {
      separator = "; ";
    } else if (lower === "set-cookie") {
      separator = "\n";
    } else {
      separator = ", ";
    }
    const existing = out[name];
    if (existing === undefined) {
      out[name] = value;
    } else {
      out[name] = existing + separator + value;
    }
  }
  return out;
}

// Parse Content-Type into { mimeType, charset } for `response.mimeType` and
// `response.charset` (and to decide whether `getResponseBody` returns the
// body as a utf-8 string or base64).
function parseContentTypeForCdp(headerList: HeaderList) {
  let raw: string | null = null;
  for (let i = 0; i < headerList.length; i++) {
    const header = headerList[i]!;
    if (byteLowerCase(header[0]) === "content-type") {
      raw = String(header[1]);
      break;
    }
  }
  if (raw === null) return { mimeType: "", charset: "" };
  const semi = StringPrototypeIndexOf(raw, ";");
  const mimeType =
    semi === -1
      ? StringPrototypeTrim(raw)
      : StringPrototypeTrim(StringPrototypeSlice(raw, 0, semi));
  let charset = "";
  if (semi !== -1) {
    const rest = StringPrototypeSlice(raw, semi + 1);
    const parts = StringPrototypeSplit(rest, ";");
    for (let i = 0; i < parts.length; i++) {
      const p = StringPrototypeTrim(parts[i]!);
      if (
        StringPrototypeStartsWith(StringPrototypeToLowerCase(p), "charset=")
      ) {
        charset = StringPrototypeTrim(StringPrototypeSlice(p, 8));
        // Strip optional surrounding quotes.
        if (
          charset.length >= 2 &&
          charset[0] === '"' &&
          charset[charset.length - 1] === '"'
        ) {
          charset = StringPrototypeSlice(charset, 1, charset.length - 1);
        }
        break;
      }
    }
  }
  return { mimeType, charset };
}

// Capture only what the caller pulls. An independently drained tee would
// bypass backpressure and make cancellation wait for the inspector branch.
function inspectResponseBody(
  stream: ReadableStreamClass<Uint8Array>,
  ctx: InspectorCtx,
  ins: InspectorNetwork,
  terminator: Terminator,
) {
  const { requestId } = ctx;
  const reader = acquireReadableStreamDefaultReader(stream);
  let totalLength = 0;
  let finished = false;
  let released = false;

  function releaseReader() {
    if (released) return;
    released = true;
    readableStreamReaderGenericRelease(reader);
  }

  function fail(err: unknown, canceled = false) {
    if (finished) return;
    finished = true;
    terminator[abortSignal.remove](onAbort);
    failFetchForInspector(ins, ctx, err, canceled);
  }

  const readable = new ReadableStream({
    type: "bytes",
    async pull(controllerArg: unknown) {
      const controller = controllerArg as ByteStreamController;
      try {
        let value: Uint8Array | null;
        // Byte streams reject empty chunks on enqueue, so skip them and keep
        // reading until there is data or the stream ends.
        do {
          value = await new Promise<Uint8Array | null>((resolve, reject) => {
            readableStreamDefaultReaderRead(reader, {
              chunkSteps: resolve,
              closeSteps: () => resolve(null),
              errorSteps: reject,
            });
          });
          if (finished) return;
        } while (
          value !== null &&
          TypedArrayPrototypeGetByteLength(value) === 0
        );
        if (value === null) {
          controller.close();
          controller.byobRequest?.respond(0);
          finished = true;
          terminator[abortSignal.remove](onAbort);
          finishFetchForInspector(ins, ctx, totalLength);
        } else {
          const len = TypedArrayPrototypeGetByteLength(value);
          totalLength += len;
          // Enqueueing transfers the buffer, so capture it first.
          safeEmit(ins.dataReceived, {
            requestId,
            timestamp: DateNow() / 1000,
            dataLength: len,
            encodedDataLength: len,
            data: value,
          });
          controller.enqueue(value);
        }
      } catch (err) {
        fail(err);
        controller.error(err);
      } finally {
        if (finished) releaseReader();
      }
    },
    cancel(reason: unknown) {
      fail("Response body canceled", true);
      return SafePromisePrototypeFinally(
        readableStreamReaderGenericCancel(reader, reason),
        releaseReader,
      );
    },
  });

  function onAbort() {
    fail(terminator.reason);
    errorReadableStream(readable, terminator.reason);
    // The resource stream's earlier abort listener settles pending reads.
    releaseReader();
  }
  terminator[abortSignal.add](onAbort);
  return readable;
}

/**
 * @param {number} rid
 * @returns {Promise<{ status: number, statusText: string, headers: [string, string][], url: string, responseRid: number, error: [string, string]? }>}
 */
function opFetchSend(rid: number): Promise<FetchSendResult> {
  return op_fetch_send(rid) as Promise<FetchSendResult>;
}

/**
 * @param {number} responseBodyRid
 * @param {AbortSignal} [terminator]
 * @returns {ReadableStream<Uint8Array>}
 */
function createResponseBodyStream(
  responseBodyRid: number,
  terminator: Terminator,
) {
  const readable = readableStreamForRid(responseBodyRid);

  function onAbort() {
    errorReadableStream(readable, terminator.reason);
    core.tryClose(responseBodyRid);
  }

  // TODO(lucacasonato): clean up registration
  terminator[abortSignal.add](onAbort);

  return readable;
}

/**
 * @param {InnerRequest} req
 * @param {boolean} recursive
 * @param {AbortSignal} terminator
 * @param {?{requestId: string, redirectResponse: object | null, finished: boolean}} inspectorCtx
 * @returns {Promise<InnerResponse>}
 */
async function mainFetch(
  req: InnerRequest,
  recursive: boolean,
  terminator: Terminator,
  inspectorCtx: InspectorCtx | null = null,
): Promise<InnerResponse> {
  // https://fetch.spec.whatwg.org/#main-fetch step 5: if the request should be
  // blocked due to a bad port, return a network error before any network I/O
  // occurs. This applies to every hop, including those reached via redirects.
  //
  // Per https://fetch.spec.whatwg.org/#block-bad-port the check only applies
  // when the URL's scheme is an HTTP(S) scheme, so https bad ports (e.g.
  // https://example.com:22) are blocked too, while non-HTTP(S) schemes are
  // left alone. The spec's ALPN note covers *new* protocols negotiated over
  // TLS; it does not exempt https fetch from the list. This matches Node's
  // undici (`requestBadPort` gates on `urlIsHttpHttpsScheme`).
  const url = new URL(req.currentUrl());
  if (
    (url.protocol === "http:" || url.protocol === "https:") &&
    url.port !== "" &&
    BAD_PORTS[url.port] === true
  ) {
    return networkError(`Requests to port ${url.port} are blocked`);
  }

  if (req.blobUrlEntry !== null) {
    if (req.method !== "GET") {
      throw new TypeError("Blob URL fetch only supports GET method");
    }

    const body = new InnerBody(req.blobUrlEntry.stream());
    terminator[abortSignal.add](() => body.error(terminator.reason));
    processUrlList(req.urlList, req.urlListProcessed);

    // Like a fresh inner response, minus the `aborted` flag (left unset).
    return {
      headerList: [
        ["content-length", String(req.blobUrlEntry.size)],
        ["content-type", req.blobUrlEntry.type],
      ],
      status: 200,
      statusMessage: "OK",
      body,
      type: "basic",
      url() {
        if (this.urlList.length == 0) return null;
        return this.urlList[this.urlList.length - 1]!;
      },
      urlList: recursive
        ? []
        : [...new SafeArrayIterator(req.urlListProcessed)],
    } as InnerResponse;
  }

  /** @type {ReadableStream<Uint8Array> | Uint8Array | null} */
  let reqBody = null;
  let reqRid = null;

  if (req.body) {
    const stream = req.body.streamOrStatic;
    const body = stream.body;

    if (TypedArrayPrototypeGetSymbolToStringTag(body) === "Uint8Array") {
      reqBody = body;
    } else if (typeof body === "string") {
      reqBody = core.encode(body);
    } else if (ObjectPrototypeIsPrototypeOf(ReadableStreamPrototype, stream)) {
      const resourceBacking = getReadableStreamResourceBacking(stream);
      if (resourceBacking) {
        reqRid = resourceBacking.rid;
      } else {
        reqRid = resourceForReadableStream(stream, req.body.length);
      }
    } else {
      throw new TypeError("Invalid body");
    }
  }

  const { requestRid, cancelHandleRid } = op_fetch(
    req.method,
    req.currentUrl(),
    req.headerList,
    req.clientRid,
    reqBody !== null || reqRid !== null,
    reqBody,
    reqRid,
  ) as FetchStarted;

  // ---- Inspector: Network.requestWillBeSent ------------------------------
  // Only fires when a debugger session has enabled Network recording.
  //
  // For redirect chains the recursive call carries an `inspectorCtx` with the
  // original requestId plus the previous hop's response, so DevTools sees:
  //   requestWillBeSent(URL_A)
  //   requestWillBeSent(URL_B, redirectResponse=<URL_A's 30x>)
  //   responseReceived(URL_B)
  // with the same requestId throughout, matching Chrome's contract.
  const inspectorNetwork = getInspectorNetwork();
  if (inspectorNetwork !== null && inspectorCtx === null && !recursive) {
    inspectorCtx = {
      requestId: inspectorNetwork.nextRequestId(),
      redirectResponse: null,
      finished: false,
    };
  }
  // If the inspector detached between the initial request and a redirect
  // hop, drop the context so we stop emitting half-events for it.
  if (inspectorNetwork === null) inspectorCtx = null;
  // `inspectorRequestId !== null` implies `inspectorNetwork !== null`: the
  // context is dropped above when the inspector is detached.
  const inspectorRequestId = inspectorCtx?.requestId ?? null;
  const inspectorRedirectResponse = inspectorCtx?.redirectResponse ?? null;
  if (inspectorRequestId !== null) {
    // hasPostData reflects whether the request carries a body at all,
    // including streamed bodies (reqRid !== null). The Rust capture uses
    // it to initialize `is_request_finished = !has_post_data`, so getting
    // this right is what keeps streaming-body requests un-finished until
    // a chunked `dataSent` path actually flushes them.
    const hasPostData = reqBody !== null || reqRid !== null;
    let postDataText;
    if (
      reqBody !== null &&
      TypedArrayPrototypeGetSymbolToStringTag(reqBody) === "Uint8Array"
    ) {
      try {
        postDataText = op_encoding_decode_single(reqBody, "utf-8", true, true);
      } catch {
        postDataText = undefined;
      }
    }
    const requestHeadersForCdp = joinHeaderValuesForCdp(
      req.headerList,
      /* lowerCaseNames */ true,
    );
    // Only declare static bodies UTF-8 when strict decoding succeeded, even
    // if Content-Type claims UTF-8. Keep a leading BOM as part of the payload.
    let requestCharset =
      parseContentTypeForCdp(req.headerList).charset || undefined;
    if (reqBody !== null && postDataText === undefined) {
      requestCharset = undefined;
    } else if (requestCharset === undefined && postDataText !== undefined) {
      requestCharset = "utf-8";
    }
    const requestWillBeSentParams: Record<string, unknown> = {
      requestId: inspectorRequestId,
      timestamp: DateNow() / 1000,
      wallTime: DateNow() / 1000,
      type: "Fetch",
      request: {
        url: req.currentUrl(),
        method: req.method,
        headers: requestHeadersForCdp,
        hasPostData,
        postData: postDataText,
      },
      // initiator: filled in by `op_inspector_emit_network_event` using
      // V8's current stack trace, so the user-code frame at the fetch()
      // call site is preserved.
      charset: requestCharset,
    };
    if (inspectorRedirectResponse !== null) {
      requestWillBeSentParams.redirectResponse = inspectorRedirectResponse;
    }
    safeEmit(inspectorNetwork!.requestWillBeSent, requestWillBeSentParams);
    // Static bodies are fully captured (or known to be binary). Mark them
    // finished so binary bodies reach getRequestPostData's binary error, not
    // its unfinished-upload error. Streamed upload capture is not implemented.
    if (reqBody !== null) {
      safeEmit(inspectorNetwork!.dataSent, {
        requestId: inspectorRequestId,
        finished: true,
      });
    }
  }

  function onAbort() {
    if (cancelHandleRid !== null) {
      core.tryClose(cancelHandleRid);
    }
  }
  terminator[abortSignal.add](onAbort);
  let resp: FetchSendResult;
  try {
    resp = await opFetchSend(requestRid);
  } catch (err) {
    failFetchForInspector(inspectorNetwork, inspectorCtx, err);
    if (terminator.aborted) return abortedNetworkError();
    throw err;
  } finally {
    if (cancelHandleRid !== null) {
      core.tryClose(cancelHandleRid);
    }
  }
  // Re-throw any body errors
  if (resp.error !== null) {
    failFetchForInspector(inspectorNetwork, inspectorCtx, resp.error[0]);
    // `resp.error` is `[detail, cause]`, where `detail` is the full reqwest
    // message and `cause` is the underlying transport error detail. Mirror
    // Node's shape: `TypeError: "fetch failed"` with the detail in `.cause`.
    const cause = resp.error[1];
    throw new TypeError("fetch failed", { cause: new Error(cause) });
  }
  if (terminator.aborted) {
    // op_fetch_send resolved successfully, so the FetchResponseResource is already in
    // the resource table. The success path below either closes resp.responseRid
    // (redirect / null-body / HEAD / CONNECT) or hands it to createResponseBodyStream,
    // which owns its lifecycle. Only this aborted-after-resolve branch needs to close
    // the rid manually, otherwise it leaks and trips the test sanitizer.
    core.tryClose(resp.responseRid);
    failFetchForInspector(inspectorNetwork, inspectorCtx, terminator.reason);
    return abortedNetworkError();
  }

  processUrlList(req.urlList, req.urlListProcessed);

  // `aborted` is deliberately left unset.
  const response = {
    headerList: resp.headers,
    status: resp.status,
    body: null,
    bodyDecoded: resp.bodyDecoded,
    statusMessage: resp.statusText,
    type: "basic",
    url() {
      if (this.urlList.length == 0) return null;
      return this.urlList[this.urlList.length - 1]!;
    },
    urlList: req.urlListProcessed,
  } as InnerResponse;

  // ---- Inspector: Network.responseReceived -------------------------------
  // Skip when we're about to follow a redirect: the 30x response becomes
  // the `redirectResponse` on the next hop's `requestWillBeSent` instead
  // of its own `responseReceived`, matching Chrome DevTools' contract.
  const willFollowRedirect =
    redirectStatus(resp.status) &&
    req.redirectMode === "follow" &&
    ArrayPrototypeSome(
      resp.headers,
      (entry) => byteLowerCase(entry[0]) === "location",
    );
  let cdpResponse = null;
  if (inspectorRequestId !== null) {
    const { mimeType, charset } = parseContentTypeForCdp(resp.headers);
    const responseHeadersForCdp = joinHeaderValuesForCdp(
      resp.headers,
      /* lowerCaseNames */ false,
    );
    cdpResponse = {
      url: resp.url || req.currentUrl(),
      status: resp.status,
      statusText: resp.statusText,
      headers: responseHeadersForCdp,
      mimeType,
      charset,
    };
    if (!willFollowRedirect) {
      safeEmit(inspectorNetwork!.responseReceived, {
        requestId: inspectorRequestId,
        timestamp: DateNow() / 1000,
        type: "Fetch",
        response: cdpResponse,
      });
    }
  }

  if (redirectStatus(resp.status)) {
    switch (req.redirectMode) {
      case "error":
        core.close(resp.responseRid);
        failFetchForInspector(
          inspectorNetwork,
          inspectorCtx,
          "Encountered redirect while redirect mode is set to 'error'",
        );
        return networkError(
          "Encountered redirect while redirect mode is set to 'error'",
        );
      case "follow":
        if (!willFollowRedirect) break;
        core.close(resp.responseRid);
        if (inspectorCtx !== null) inspectorCtx.redirectResponse = cdpResponse;
        try {
          const redirected = await httpRedirectFetch(
            req,
            response,
            terminator,
            inspectorCtx,
          );
          if (redirected.type === "error") {
            failFetchForInspector(
              inspectorNetwork,
              inspectorCtx,
              redirected.aborted ? terminator.reason : redirected.error,
            );
          }
          return redirected;
        } catch (err) {
          failFetchForInspector(inspectorNetwork, inspectorCtx, err);
          throw err;
        }
      case "manual":
        break;
    }
  }

  if (nullBodyStatus(response.status)) {
    core.close(resp.responseRid);
    finishFetchForInspector(inspectorNetwork, inspectorCtx, 0);
  } else {
    if (req.method === "HEAD" || req.method === "CONNECT") {
      response.body = null;
      core.close(resp.responseRid);
      finishFetchForInspector(inspectorNetwork, inspectorCtx, 0);
    } else {
      let bodyStream = createResponseBodyStream(resp.responseRid, terminator);
      if (inspectorRequestId !== null && inspectorNetwork!.isEnabled()) {
        bodyStream = inspectResponseBody(
          bodyStream,
          inspectorCtx!,
          inspectorNetwork!,
          terminator,
        );
      }
      response.body = new InnerBody(bodyStream);
    }
  }

  if (recursive) return response;

  if (response.urlList.length === 0) {
    processUrlList(req.urlList, req.urlListProcessed);
    response.urlList = [...new SafeArrayIterator(req.urlListProcessed)];
  }

  return response;
}

/**
 * @param {InnerRequest} request
 * @param {InnerResponse} response
 * @param {AbortSignal} terminator
 * @param {?{requestId: string, redirectResponse: object | null, finished: boolean}} inspectorCtx
 *   Shared across redirects for a stable requestId and a single terminal
 *   event. Each hop carries its response to the next `requestWillBeSent`.
 * @returns {Promise<InnerResponse>}
 */
function httpRedirectFetch(
  request: InnerRequest,
  response: InnerResponse,
  terminator: Terminator,
  inspectorCtx: InspectorCtx | null = null,
): InnerResponse | Promise<InnerResponse> {
  const locationHeaders = ArrayPrototypeFilter(
    response.headerList,
    (entry) => byteLowerCase(entry[0]) === "location",
  );
  if (locationHeaders.length === 0) {
    return response;
  }

  const currentURL = new URL(request.currentUrl());
  const locationURL = new URL(
    locationHeaders[0][1],
    response.url() ?? undefined,
  );
  if (locationURL.hash === "") {
    locationURL.hash = currentURL.hash;
  }
  if (locationURL.protocol !== "https:" && locationURL.protocol !== "http:") {
    return networkError("Can not redirect to a non HTTP(s) url");
  }
  if (request.redirectCount === 20) {
    return networkError("Maximum number of redirects (20) reached");
  }
  request.redirectCount++;
  if (
    response.status !== 303 &&
    request.body !== null &&
    request.body.source === null
  ) {
    return networkError(
      "Can not redeliver a streaming request body after a redirect",
    );
  }
  if (
    ((response.status === 301 || response.status === 302) &&
      request.method === "POST") ||
    (response.status === 303 &&
      request.method !== "GET" &&
      request.method !== "HEAD")
  ) {
    request.method = "GET";
    request.body = null;
    for (let i = 0; i < request.headerList.length; i++) {
      if (
        ArrayPrototypeIncludes(
          REQUEST_BODY_HEADER_NAMES,
          byteLowerCase(request.headerList[i]![0]),
        )
      ) {
        ArrayPrototypeSplice(request.headerList, i, 1);
        i--;
      }
    }
  }

  // Drop redirect-sensitive headers when crossing origins.
  if (locationURL.origin !== currentURL.origin) {
    for (let i = 0; i < request.headerList.length; i++) {
      if (
        ArrayPrototypeIncludes(
          REDIRECT_SENSITIVE_HEADER_NAMES,
          byteLowerCase(request.headerList[i]![0]),
        )
      ) {
        ArrayPrototypeSplice(request.headerList, i, 1);
        i--;
      }
    }
  }

  if (request.body !== null) {
    const res = extractBody(request.body.source);
    request.body = res.body;
  }
  ArrayPrototypePush(request.urlList, () => locationURL.href);
  return mainFetch(request, true, terminator, inspectorCtx);
}

/**
 * @param {RequestInfo} input
 * @param {RequestInit} init
 */
function fetch(
  input: RequestInfo,
  init: RequestInit | undefined = undefined,
): Promise<ResponseClass> {
  // There is an async dispatch later that causes a stack trace disconnect.
  // We reconnect it by assigning the result of that dispatch to `opPromise`,
  // awaiting `opPromise` in an inner function also named `fetch()` and
  // returning the result from that.
  let opPromise: Promise<unknown> | undefined = undefined;
  // 1.
  const result = new Promise<ResponseClass>((resolve, reject) => {
    const prefix = "Failed to execute 'fetch'";
    webidl.requiredArguments(arguments.length, 1, prefix);
    // 2.
    const requestObject = new Request(input, init);

    // 3.
    const request = toInnerRequest(requestObject);
    // 4.
    if (requestObject.signal.aborted) {
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the rejection reason is an abort reason or a caught value, which can be anything
      reject(abortFetch(request, null, requestObject.signal.reason));
      return;
    }
    // 7.
    let responseObject: ResponseClass | null = null;
    // 9.
    let locallyAborted = false;
    // 10.
    function onabort() {
      locallyAborted = true;
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the rejection reason is an abort reason or a caught value, which can be anything
      reject(abortFetch(request, responseObject, requestObject.signal.reason));
    }
    requestObject.signal[abortSignal.add](onabort);

    if (!requestObject.headers.has("Accept")) {
      ArrayPrototypePush(request.headerList, ["Accept", "*/*"]);
    }

    if (!requestObject.headers.has("Accept-Language")) {
      ArrayPrototypePush(request.headerList, ["Accept-Language", "*"]);
    }

    // 12.
    opPromise = PromisePrototypeCatch(
      PromisePrototypeThen(
        mainFetch(request, false, requestObject.signal),
        (response) => {
          // 12.1.
          if (locallyAborted) return;
          // 12.2.
          if (response.aborted) {
            // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the rejection reason is an abort reason or a caught value, which can be anything
            reject(
              abortFetch(request, responseObject, requestObject.signal.reason),
            );
            requestObject.signal[abortSignal.remove](onabort);
            return;
          }
          // 12.3.
          if (response.type === "error") {
            const err = new TypeError(
              "Fetch failed: " + (response.error ?? "unknown error"),
            );
            reject(err);
            requestObject.signal[abortSignal.remove](onabort);
            return;
          }
          responseObject = fromInnerResponse(response, "immutable");

          resolve(responseObject);
          requestObject.signal[abortSignal.remove](onabort);
        },
      ),
      (err) => {
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the rejection reason is an abort reason or a caught value, which can be anything
        reject(err);
        requestObject.signal[abortSignal.remove](onabort);
      },
    );
  });

  if (opPromise) {
    // `result` can reject before `opPromise` settles (an abort): mark it as
    // handled, the wrapper below reports it to the caller.
    void PromisePrototypeCatch(result, () => {});
    return (async function fetch() {
      // eslint-disable-next-line @typescript-eslint/await-thenable -- yields to the microtask queue on purpose
      await opPromise;
      return result;
    })();
  }
  return result;
}

function abortFetch(
  request: InnerRequest,
  responseObject: Parameters<typeof toInnerResponse>[0] | null,
  error: unknown,
) {
  if (request.body !== null) {
    // Cancel the body if we haven't taken it as a resource yet
    if (!request.body.streamOrStatic.locked) {
      request.body.cancel(error);
    }
  }
  if (responseObject !== null) {
    // `responseObject` was created by `fromInnerResponse`, so it has an inner response.
    const response = toInnerResponse(responseObject)!;
    if (response.body !== null) response.body.error(error);
  }
  return error;
}

/**
 * Handle the Response argument to the WebAssembly streaming APIs, after
 * resolving if it was passed as a promise. This function should be registered
 * through `Deno.core.setWasmStreamingCallback`.
 *
 * @param {any} source The source parameter that the WebAssembly streaming API
 * was called with. If it was called with a Promise, `source` is the resolved
 * value of that promise.
 * @param {number} rid An rid that represents the wasm streaming resource.
 */
function handleWasmStreaming(source: unknown, rid: number) {
  // This implements part of
  // https://webassembly.github.io/spec/web-api/#compile-a-potential-webassembly-response
  try {
    const res = webidl.converters["Response"](
      source,
      "Failed to execute 'WebAssembly.compileStreaming'",
      "Argument 1",
    );

    // 2.3.
    // The spec is ambiguous here, see
    // https://github.com/WebAssembly/spec/issues/1138. The WPT tests expect
    // the raw value of the Content-Type attribute lowercased. We ignore this
    // for file:// because file fetches don't have a Content-Type.
    if (!StringPrototypeStartsWith(res.url, "file://")) {
      const contentType = res.headers.get("Content-Type");
      if (
        typeof contentType !== "string" ||
        StringPrototypeToLowerCase(contentType) !== "application/wasm"
      ) {
        throw new TypeError("Invalid WebAssembly content type");
      }
    }

    // 2.5.
    if (!res.ok) {
      throw new TypeError(
        `Failed to receive WebAssembly content: HTTP status code ${res.status}`,
      );
    }

    // Pass the resolved URL to v8.
    op_wasm_streaming_set_url(rid, res.url);

    if (res.body !== null) {
      // 2.6.
      // Rather than consuming the body as an ArrayBuffer, this feeds each chunk
      // to the streaming compiler as soon as it's available. Instead of reading
      // the body chunk-by-chunk in JS and calling `op_wasm_streaming_feed` once
      // per chunk, hand the underlying stream resource to `op_pipe` with the
      // wasm streaming resource as the sink (`WasmStreamingResource` implements
      // `Resource::write`), so a single async op pumps the bytes straight into
      // V8's streaming compiler.
      const stream = res.body;
      const resourceBacking = getReadableStreamResourceBacking(stream);
      let streamRid, closeStreamRid;
      if (resourceBacking) {
        // Fast path: feed straight from the body's backing resource. Acquire a
        // reader and mark the stream disturbed (as the response-body fast path
        // does) so nothing else consumes it and, crucially, so the stream stays
        // referenced until we're done. Otherwise it could be GC'd mid-feed and
        // its finalizer would close (and thereby cancel the read of) the backing
        // resource out from under us.
        acquireReadableStreamDefaultReader(stream);
        readableStreamDisturb(stream);
        streamRid = resourceBacking.rid;
        // Only close the resource if the stream owns it (mirrors the fast path
        // in `readableStreamCollectIntoUint8Array`).
        closeStreamRid = resourceBacking.autoClose;
      } else {
        // We allocated the resource, so we own it and must close it.
        streamRid = resourceForReadableStream(stream);
        closeStreamRid = true;
      }

      // Pump the bytes in Rust, then reconcile the stream and the wasm
      // streaming resource. This is wrapped in an async IIFE (rather than a
      // `.then`/`.catch` pair) so that nothing thrown while handling the
      // result can escape as an unhandled rejection.
      void PromisePrototypeThen(
        (async () => {
          let feedError;
          try {
            await op_pipe(streamRid, rid, undefined);
          } catch (err) {
            feedError = err;
          }
          if (resourceBacking) {
            releaseReadableStreamResourceBacking(stream, resourceBacking);
          } else if (closeStreamRid) {
            core.tryClose(streamRid);
          }

          // If the request was aborted, the body stream was errored with the
          // abort reason (e.g. an AbortError). Surface that reason rather than
          // the op's generic cancellation error, and don't try to close an
          // already-errored stream (which would assert).
          const storedError = resourceBacking
            ? getReadableStreamStoredError(stream)
            : undefined;
          if (storedError !== undefined) {
            // 2.8
            core.abortWasmStreaming(rid, storedError);
          } else if (feedError !== undefined) {
            // 2.8
            if (resourceBacking) readableStreamError(stream, feedError);
            core.abortWasmStreaming(rid, feedError);
          } else {
            // 2.7
            if (resourceBacking) readableStreamClose(stream);
            core.close(rid);
          }
        })(),
      );
    } else {
      // 2.7
      core.close(rid);
    }
  } catch (err) {
    // 2.8
    core.abortWasmStreaming(rid, err);
  }
}

export { fetch, handleWasmStreaming, mainFetch };
