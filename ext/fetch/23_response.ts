// Copyright 2018-2026 the Deno authors. MIT license.

import { core, primordials } from "ext:core/mod.js";
import {
  op_http_drop_response_native as opHttpDropResponseNative,
  op_http_new_response_native_headers as opHttpNewResponseNativeHeaders,
} from "ext:core/ops";
import * as webidl from "ext:deno_webidl/00_webidl.js";
import { createFilteredInspectProxy } from "ext:deno_web/00_inspect_proxy.js";
import {
  byteLowerCase,
  HTTP_TAB_OR_SPACE,
  regexMatcher,
  serializeJSValueToJSONString,
} from "ext:deno_web/00_infra.js";
import type { InnerBody } from "ext:deno_fetch/22_body.js";
import { extractBody, mixinBody } from "ext:deno_fetch/22_body.js";
import { getLocationHref } from "ext:deno_web/12_location.js";
import { extractMimeType } from "ext:deno_web/01_mimesniff.js";
import { URL } from "ext:deno_web/00_url.js";
import {
  fillHeaderList,
  getDecodeSplitHeader,
  guardFromHeaders,
  headersFromHeaderList,
} from "ext:deno_fetch/20_headers.js";
import type {
  Headers as HeadersClass,
  HeadersGuard,
} from "ext:deno_fetch/20_headers.js";
import { markNotSerializable } from "ext:deno_web/00_not_serializable.js";
const {
  ArrayPrototypeFilter,
  ArrayPrototypeMap,
  ArrayPrototypePush,
  ObjectDefineProperties,
  ObjectHasOwn,
  ObjectPrototypeIsPrototypeOf,
  RangeError,
  RegExpPrototypeExec,
  SafeArrayIterator,
  SafeFinalizationRegistry,
  SafeRegExp,
  Symbol,
  SymbolFor,
  SymbolIterator,
  TypeError,
  TypedArrayPrototypeGetSymbolToStringTag,
} = primordials;

const VCHAR = ["\x21-\x7E"];
const OBS_TEXT = ["\x80-\xFF"];

const REASON_PHRASE = [
  ...new SafeArrayIterator(HTTP_TAB_OR_SPACE),
  ...new SafeArrayIterator(VCHAR),
  ...new SafeArrayIterator(OBS_TEXT),
];
const REASON_PHRASE_MATCHER = regexMatcher(REASON_PHRASE);
const REASON_PHRASE_RE = new SafeRegExp(`^[${REASON_PHRASE_MATCHER}]*$`);

const _response: unique symbol = Symbol("response") as never;
const _headers: unique symbol = Symbol("headers") as never;
const _headersGuard: unique symbol = Symbol("headers guard") as never;
const _mimeType: unique symbol = Symbol("mime type") as never;
const _body: unique symbol = Symbol("body") as never;
const _serveFastStatus: unique symbol = Symbol("serve fast status") as never;
const _serveFastBody: unique symbol = Symbol("serve fast body") as never;
const _serveFastHeaderKind: unique symbol = Symbol(
  "serve fast header kind",
) as never;
const _serveFastContentType: unique symbol = Symbol(
  "serve fast content type",
) as never;
const _serveFastConsumed: unique symbol = Symbol(
  "serve fast consumed",
) as never;
const _serveNativeResponse: unique symbol = Symbol(
  "serve native response",
) as never;
const _lazyStaticBody: unique symbol = Symbol("lazy static body") as never;
const _lazyStaticContentType: unique symbol = Symbol(
  "lazy static content type",
) as never;

const SERVE_FAST_HEADER_NONE = 0;
const SERVE_FAST_HEADER_DEFAULT_TEXT = 1;
const SERVE_FAST_HEADER_CONTENT_TYPE = 2;
const _brand: typeof webidl.brand = webidl.brand;
const nativeResponseRegistry = new SafeFinalizationRegistry(
  opHttpDropResponseNative,
);

// it's slightly faster to cache these
const webidlConvertersBodyInitDomString =
  webidl.converters["BodyInit_DOMString?"];
const webidlConvertersUSVString = webidl.converters["USVString"];
const webidlConvertersUnsignedShort = webidl.converters["unsigned short"];
const webidlConvertersAny = webidl.converters["any"];
const webidlConvertersByteString = webidl.converters["ByteString"];
const webidlConvertersHeadersInit = webidl.converters["HeadersInit"];

type HeaderList = [string, string][];

interface InnerResponse {
  type: "basic" | "cors" | "default" | "error" | "opaque" | "opaqueredirect";
  url(): string | null;
  urlList: string[];
  status: number;
  statusMessage: string;
  headerList: HeaderList;
  body: InnerBody | null;
  aborted: boolean;
  bodyDecoded?: boolean | undefined;
  error?: string;
  external?: unknown;
}

interface ResponseInitInternal {
  status: number;
  statusText: string;
  headers: [string, string][] | Record<string, string> | undefined;
}

type BodyWithType = {
  body: InnerBody;
  contentType: string | null;
} | null;

type Inspect = (value: unknown, options?: unknown) => string;

/**
 * @typedef InnerResponse
 * @property {"basic" | "cors" | "default" | "error" | "opaque" | "opaqueredirect"} type
 * @property {() => string | null} url
 * @property {string[]} urlList
 * @property {number} status
 * @property {string} statusMessage
 * @property {[string, string][]} headerList
 * @property {null | typeof __window.bootstrap.fetchBody.InnerBody} body
 * @property {boolean} aborted
 * @property {boolean} [bodyDecoded] body was transparently decompressed by
 * fetch; `content-encoding`/`content-length`/`transfer-encoding` in
 * `headerList` describe the encoded wire body, not `body`
 * @property {string} [error]
 */

/**
 * @param {number} status
 * @returns {boolean}
 */
function nullBodyStatus(status: number): boolean {
  return status === 101 || status === 204 || status === 205 || status === 304;
}

/**
 * @param {number} status
 * @returns {boolean}
 */
function redirectStatus(status: number): boolean {
  return (
    status === 301 ||
    status === 302 ||
    status === 303 ||
    status === 307 ||
    status === 308
  );
}

/**
 * https://fetch.spec.whatwg.org/#concept-response-clone
 * @param {InnerResponse} response
 * @returns {InnerResponse}
 */
function cloneInnerResponse(response: InnerResponse): InnerResponse {
  const urlList = [...new SafeArrayIterator(response.urlList)];
  const headerList: HeaderList = ArrayPrototypeMap(
    response.headerList,
    (x: [string, string]): [string, string] => [x[0], x[1]],
  ) as HeaderList;

  let body: InnerBody | null = null;
  if (response.body !== null) {
    body = response.body.clone();
  }

  return {
    type: response.type,
    body,
    headerList,
    urlList,
    status: response.status,
    statusMessage: response.statusMessage,
    aborted: response.aborted,
    bodyDecoded: response.bodyDecoded,
    url() {
      if (this.urlList.length == 0) return null;
      return this.urlList[this.urlList.length - 1]!;
    },
  };
}

/**
 * @returns {InnerResponse}
 */
function newInnerResponse(status = 200, statusMessage = ""): InnerResponse {
  return {
    type: "default",
    body: null,
    headerList: [],
    urlList: [],
    status,
    statusMessage,
    aborted: false,
    bodyDecoded: false,
    url() {
      if (this.urlList.length == 0) return null;
      return this.urlList[this.urlList.length - 1]!;
    },
  };
}

/**
 * @param {Response} response
 * @returns {HeaderList}
 */
function responseHeaderList(response: Response): HeaderList {
  materializeLazyStaticBody(response);
  const lazyStaticContentType = response[_lazyStaticContentType];
  if (lazyStaticContentType !== null) {
    ArrayPrototypePush(response[_response].headerList, [
      "content-type",
      lazyStaticContentType,
    ]);
    response[_lazyStaticContentType] = null;
  }
  return response[_response].headerList;
}

/**
 * Header list of an inner response as it should be written when the response
 * is re-serialized (HTTP server response, cache storage). When `fetch`
 * transparently decompressed the body, the header list keeps the
 * `content-encoding`/`content-length`/`transfer-encoding` headers of the
 * encoded wire body per the fetch spec, but they don't describe the decoded
 * body being serialized, so they are dropped here.
 *
 * @param {InnerResponse} inner
 * @returns {[string, string][]}
 */
function wireHeaderList(inner: InnerResponse): HeaderList {
  if (!inner.bodyDecoded) {
    return inner.headerList;
  }
  return ArrayPrototypeFilter(inner.headerList, (header: [string, string]) => {
    const name = byteLowerCase(header[0]);
    return (
      name !== "content-encoding" &&
      name !== "content-length" &&
      name !== "transfer-encoding"
    );
  });
}

/**
 * @param {Response} response
 * @returns {"immutable" | "request" | "request-no-cors" | "response" | "none"}
 */
function responseHeaderGuard(
  response: Response,
): "immutable" | "request" | "request-no-cors" | "response" | "none" {
  const headers = response[_headers];
  return headers === null ? response[_headersGuard] : guardFromHeaders(headers);
}

/**
 * @param {Response} response
 * @returns {Headers}
 */
function responseHeaders(response: Response): InstanceType<typeof Headers> {
  dropServeNativeResponse(response);
  dropServeFastStatic(response);
  let headers = response[_headers];
  if (headers === null) {
    headers = headersFromHeaderList(
      responseHeaderList(response),
      response[_headersGuard],
    );
    response[_headers] = headers;
  }
  return headers;
}

function initializeResponseBase(
  response: Response,
  inner: InnerResponse,
  guard: HeadersGuard,
): void {
  response[_response] = inner;
  response[_headers] = null;
  response[_headersGuard] = guard;
  response[_serveFastStatus] = 0;
  response[_serveFastBody] = null;
  response[_serveFastHeaderKind] = SERVE_FAST_HEADER_NONE;
  response[_serveFastContentType] = null;
  response[_serveFastConsumed] = false;
  response[_serveNativeResponse] = null;
  response[_lazyStaticBody] = null;
  response[_lazyStaticContentType] = null;
}

function setServeFastStatic(
  response: Response,
  status: number,
  body: string | Uint8Array,
  headerKind: number,
  contentType: string | null,
): void {
  response[_serveFastStatus] = status;
  response[_serveFastBody] = body;
  response[_serveFastHeaderKind] = headerKind;
  response[_serveFastContentType] = contentType;
}

function dropServeFastStatic(response: Response): void {
  response[_serveFastStatus] = 0;
  response[_serveFastBody] = null;
  response[_serveFastHeaderKind] = SERVE_FAST_HEADER_NONE;
  response[_serveFastContentType] = null;
}

function dropServeNativeResponse(response: Response): void {
  const native = response[_serveNativeResponse];
  if (native === null || native === undefined) return;
  response[_serveNativeResponse] = null;
  nativeResponseRegistry.unregister(response);
  opHttpDropResponseNative(native);
}

function setServeNativeResponse(response: Response, native: unknown): void {
  dropServeNativeResponse(response);
  if (native === null || native === undefined) return;
  response[_serveNativeResponse] = native;
  nativeResponseRegistry.register(response, native, response);
}

function setServeNativeFromHeaders(
  response: Response,
  status: number,
  body: string | Uint8Array,
  headers: HeaderList,
): void {
  const native = opHttpNewResponseNativeHeaders(body, status, headers);
  setServeNativeResponse(response, native);
}

function maybeSetServeFastStaticFromInner(
  response: Response,
  body: string | Uint8Array,
): boolean {
  if (response[_response].status !== 200) return false;

  const headers = responseHeaderList(response);
  if (headers.length === 0) {
    setServeFastStatic(response, 200, body, SERVE_FAST_HEADER_NONE, null);
    return true;
  }

  if (
    headers.length === 1 &&
    byteLowerCase(headers[0]![0]) === "content-type"
  ) {
    const contentType = headers[0]![1];
    setServeFastStatic(
      response,
      200,
      body,
      contentType === "text/plain;charset=UTF-8"
        ? SERVE_FAST_HEADER_DEFAULT_TEXT
        : SERVE_FAST_HEADER_CONTENT_TYPE,
      contentType,
    );
    return true;
  }

  return false;
}

function maybeSetServeNativeFromInner(response: Response): void {
  if (response[_response].status === 0) return;
  if (response[_response].body === null) {
    return;
  }

  const body = response[_response].body.streamOrStatic?.body;
  if (
    typeof body !== "string" &&
    TypedArrayPrototypeGetSymbolToStringTag(body) !== "Uint8Array"
  ) {
    return;
  }
  if (maybeSetServeFastStaticFromInner(response, body)) {
    return;
  }
  setServeNativeFromHeaders(
    response,
    response[_response].status,
    body,
    responseHeaderList(response),
  );
}

function materializeLazyStaticBody(response: Response): void {
  const lazyStaticBody = response[_lazyStaticBody];
  if (lazyStaticBody === null || lazyStaticBody === undefined) return;

  dropServeNativeResponse(response);
  const { body, contentType } = extractBody(lazyStaticBody);
  const lazyStaticContentType = response[_lazyStaticContentType];
  response[_response].body = body;
  if (lazyStaticContentType !== null || contentType !== null) {
    ArrayPrototypePush(response[_response].headerList, [
      "Content-Type",
      lazyStaticContentType ?? contentType,
    ]);
  }
  response[_lazyStaticBody] = null;
  response[_lazyStaticContentType] = null;
}

function markMaterializedBodyConsumed(response: Response): void {
  const body = response[_response].body;
  const streamOrStatic = body?.streamOrStatic;
  if (streamOrStatic?.consumed === false) {
    streamOrStatic.consumed = true;
  }
}

function tryGetSingleContentTypeHeader(value: unknown): string | null {
  if (
    typeof value !== "object" ||
    value === null ||
    (value as Record<PropertyKey, unknown>)[SymbolIterator] !== undefined ||
    core.isProxy(value)
  ) {
    return null;
  }

  const object = value as Record<string, unknown>;

  let contentType: unknown = undefined;
  let headerName: string | undefined = undefined;
  for (const key in object) {
    if (!ObjectHasOwn(object, key)) {
      continue;
    }
    if (headerName !== undefined) {
      return null;
    }
    if (
      key !== "content-type" &&
      key !== "Content-Type" &&
      byteLowerCase(key) !== "content-type"
    ) {
      return null;
    }
    headerName = key;
    contentType = object[key];
  }

  if (headerName === undefined) {
    return null;
  }

  if (
    contentType !== "text/plain" &&
    contentType !== "text/plain;charset=UTF-8" &&
    contentType !== "application/json"
  ) {
    return null;
  }

  return contentType;
}

function tryFillSingleContentTypeHeader(
  list: HeaderList,
  object: unknown,
): boolean {
  const contentType = tryGetSingleContentTypeHeader(object);
  if (contentType === null) {
    return false;
  }
  // Safe to bypass normal header validation: tryGetSingleContentTypeHeader()
  // accepts only the exact literal content-type values listed above.
  ArrayPrototypePush(list, ["content-type", contentType]);
  return true;
}

function tryInitializeStaticResponseFast(
  response: Response,
  init: ResponseInitInternal,
  bodyWithType: BodyWithType,
): boolean {
  if (bodyWithType === null || init.status !== 200 || init.statusText !== "") {
    return false;
  }

  const { body, contentType } = bodyWithType;
  const staticBody = body.streamOrStatic?.body;
  if (
    typeof staticBody !== "string" &&
    TypedArrayPrototypeGetSymbolToStringTag(staticBody) !== "Uint8Array"
  ) {
    return false;
  }

  let serveContentType: string | null = contentType;
  if (init.headers !== undefined) {
    serveContentType = tryGetSingleContentTypeHeader(init.headers);
    if (serveContentType === null) {
      return false;
    }
    response[_lazyStaticContentType] = serveContentType;
  } else if (contentType !== null) {
    response[_lazyStaticContentType] = contentType;
  }

  response[_response].body = body;
  if (serveContentType === null) {
    setServeFastStatic(response, 200, staticBody, SERVE_FAST_HEADER_NONE, null);
  } else {
    setServeFastStatic(
      response,
      200,
      staticBody,
      serveContentType === "text/plain;charset=UTF-8"
        ? SERVE_FAST_HEADER_DEFAULT_TEXT
        : SERVE_FAST_HEADER_CONTENT_TYPE,
      serveContentType,
    );
  }
  return true;
}

/**
 * @param {string} error
 * @returns {InnerResponse}
 */
function networkError(error: string): InnerResponse {
  const resp = newInnerResponse(0);
  resp.type = "error";
  resp.error = error;
  return resp;
}

/**
 * @returns {InnerResponse}
 */
function abortedNetworkError(): InnerResponse {
  const resp = networkError("aborted");
  resp.aborted = true;
  return resp;
}

/**
 * https://fetch.spec.whatwg.org#initialize-a-response
 * @param {Response} response
 * @param {ResponseInit} init
 * @param {{ body: fetchBody.InnerBody, contentType: string | null } | null} bodyWithType
 */
function initializeAResponse(
  response: Response,
  init: ResponseInitInternal,
  bodyWithType: BodyWithType,
  prefix: string,
  context: string,
): void {
  // 1.
  if ((init.status < 200 || init.status > 599) && init.status != 101) {
    throw new RangeError(
      `The status provided (${init.status}) is not equal to 101 and outside the range [200, 599]`,
    );
  }

  // 2.
  if (
    init.statusText &&
    RegExpPrototypeExec(REASON_PHRASE_RE, init.statusText) === null
  ) {
    throw new TypeError(`Invalid status text: "${init.statusText}"`);
  }

  // 3.
  response[_response].status = init.status;

  // 4.
  response[_response].statusMessage = init.statusText;
  // 5.
  if (init.headers !== undefined) {
    const list = responseHeaderList(response);
    if (!tryFillSingleContentTypeHeader(list, init.headers)) {
      fillHeaderList(list, init.headers, prefix, context);
    }
  }

  // 6.
  if (bodyWithType !== null) {
    if (nullBodyStatus(response[_response].status)) {
      throw new TypeError("Response with null body status cannot have body");
    }

    const { body, contentType } = bodyWithType;
    response[_response].body = body;

    if (contentType !== null) {
      const list = responseHeaderList(response);
      let hasContentType = false;
      for (let i = 0; i < list.length; i++) {
        if (byteLowerCase(list[i]![0]) === "content-type") {
          hasContentType = true;
          break;
        }
      }
      if (!hasContentType) {
        ArrayPrototypePush(list, ["Content-Type", contentType]);
      }
    }
  }
  maybeSetServeNativeFromInner(response);
}

/**
 * @param {Response} response
 * @param {{ body: fetchBody.InnerBody, contentType: string | null } | null} bodyWithType
 */
function initializeAResponseDefault(
  response: Response,
  bodyWithType: BodyWithType,
): void {
  if (bodyWithType === null) {
    maybeSetServeNativeFromInner(response);
    return;
  }

  const { body, contentType } = bodyWithType;
  response[_response].body = body;
  const staticBody = body.streamOrStatic?.body;
  if (contentType !== null) {
    ArrayPrototypePush(response[_response].headerList, [
      "Content-Type",
      contentType,
    ]);
    if (
      typeof staticBody === "string" ||
      TypedArrayPrototypeGetSymbolToStringTag(staticBody) === "Uint8Array"
    ) {
      if (contentType === "text/plain;charset=UTF-8") {
        setServeFastStatic(
          response,
          200,
          staticBody,
          SERVE_FAST_HEADER_DEFAULT_TEXT,
          null,
        );
      } else {
        setServeFastStatic(
          response,
          200,
          staticBody,
          SERVE_FAST_HEADER_CONTENT_TYPE,
          contentType,
        );
      }
    }
  } else if (
    typeof staticBody === "string" ||
    TypedArrayPrototypeGetSymbolToStringTag(staticBody) === "Uint8Array"
  ) {
    setServeFastStatic(response, 200, staticBody, SERVE_FAST_HEADER_NONE, null);
  }
}

class Response {
  declare [_response]: InnerResponse;
  declare [_headers]: HeadersClass | null;
  declare [_headersGuard]: HeadersGuard;
  declare [_serveFastStatus]: number;
  declare [_serveFastBody]: string | Uint8Array | null;
  declare [_serveFastHeaderKind]: number;
  declare [_serveFastContentType]: string | null;
  declare [_serveFastConsumed]: boolean;
  declare [_serveNativeResponse]: unknown;
  declare [_lazyStaticBody]: string | Uint8Array | null;
  declare [_lazyStaticContentType]: string | null;
  declare [_brand]: typeof webidl.brand;

  get [_mimeType]() {
    const values = getDecodeSplitHeader(
      responseHeaderList(this),
      "Content-Type",
    );
    return extractMimeType(values);
  }
  get [_body]() {
    const serveFastConsumed = this[_serveFastConsumed];
    materializeLazyStaticBody(this);
    if (serveFastConsumed) {
      markMaterializedBodyConsumed(this);
    }
    return this[_response].body;
  }

  /**
   * @returns {Response}
   */
  static error() {
    const inner = newInnerResponse(0);
    inner.type = "error";
    const response = webidl.createBranded(Response);
    initializeResponseBase(response, inner, "immutable");
    maybeSetServeNativeFromInner(response);
    return response;
  }

  /**
   * @param {string} url
   * @param {number} status
   * @returns {Response}
   */
  static redirect(url: string, status: number = 302): Response {
    const prefix = "Failed to execute 'Response.redirect'";
    url = webidlConvertersUSVString(url, prefix, "Argument 1");
    status = webidlConvertersUnsignedShort(status, prefix, "Argument 2");

    const baseURL = getLocationHref();
    const parsedURL = new URL(url, baseURL);
    if (!redirectStatus(status)) {
      throw new RangeError(`Invalid redirect status code: ${status}`);
    }
    const inner = newInnerResponse(status);
    inner.type = "default";
    ArrayPrototypePush(inner.headerList, ["Location", parsedURL.href]);
    const response = webidl.createBranded(Response);
    initializeResponseBase(response, inner, "immutable");
    maybeSetServeNativeFromInner(response);
    return response;
  }

  /**
   * @param {any} data
   * @param {ResponseInit} init
   * @returns {Response}
   */
  static json(
    data: unknown = undefined,
    rawInit: unknown = undefined,
  ): Response {
    const prefix = "Failed to execute 'Response.json'";
    data = webidlConvertersAny(data);
    const defaultInit = rawInit === undefined || rawInit === null;
    if (defaultInit) {
      const str = serializeJSValueToJSONString(data);
      const response = webidl.createBranded(Response);
      initializeResponseBase(response, newInnerResponse(), "response");
      response[_lazyStaticBody] = str;
      response[_lazyStaticContentType] = "application/json";
      setServeFastStatic(
        response,
        200,
        str,
        SERVE_FAST_HEADER_CONTENT_TYPE,
        "application/json",
      );
      return response;
    }
    const init = webidlConvertersResponseInitFast(
      rawInit,
      prefix,
      "Argument 2",
    );

    const str = serializeJSValueToJSONString(data);
    const res = extractBody(str);
    res.contentType = "application/json";
    const response = webidl.createBranded(Response);
    initializeResponseBase(response, newInnerResponse(), "response");
    if (tryInitializeStaticResponseFast(response, init, res)) {
      return response;
    }
    initializeAResponse(response, init, res, prefix, "Argument 2");
    return response;
  }

  /**
   * @param {BodyInit | null} body
   * @param {ResponseInit} init
   */
  constructor(rawBody: unknown = null, rawInit: unknown = undefined) {
    if (rawBody === _brand) {
      this[_brand] = _brand;
      return;
    }

    const prefix = "Failed to construct 'Response'";
    const body: string | object | null = webidlConvertersBodyInitDomString(
      rawBody,
      prefix,
      "Argument 1",
    );
    const defaultInit = rawInit === undefined || rawInit === null;
    const init = defaultInit
      ? undefined
      : webidlConvertersResponseInitFast(rawInit, prefix, "Argument 2");

    this[_brand] = _brand;
    initializeResponseBase(this, newInnerResponse(), "response");

    let bodyWithType: BodyWithType = null;
    if (body !== null) {
      if (defaultInit && typeof body === "string") {
        this[_lazyStaticBody] = body;
        setServeFastStatic(
          this,
          200,
          body,
          SERVE_FAST_HEADER_DEFAULT_TEXT,
          null,
        );
        return;
      }
      bodyWithType = extractBody(body);
    }
    if (defaultInit) {
      initializeAResponseDefault(this, bodyWithType);
    } else {
      if (tryInitializeStaticResponseFast(this, init!, bodyWithType)) {
        return;
      }
      initializeAResponse(this, init!, bodyWithType, prefix, "Argument 2");
    }
  }

  /**
   * @returns {"basic" | "cors" | "default" | "error" | "opaque" | "opaqueredirect"}
   */
  get type() {
    webidl.assertBranded(this, ResponsePrototype);
    return this[_response].type;
  }

  /**
   * @returns {string}
   */
  get url() {
    webidl.assertBranded(this, ResponsePrototype);
    const url = this[_response].url();
    if (url === null) return "";
    const newUrl = new URL(url);
    newUrl.hash = "";
    return newUrl.href;
  }

  /**
   * @returns {boolean}
   */
  get redirected() {
    webidl.assertBranded(this, ResponsePrototype);
    return this[_response].urlList.length > 1;
  }

  /**
   * @returns {number}
   */
  get status() {
    webidl.assertBranded(this, ResponsePrototype);
    return this[_response].status;
  }

  /**
   * @returns {boolean}
   */
  get ok() {
    webidl.assertBranded(this, ResponsePrototype);
    const status = this[_response].status;
    return status >= 200 && status <= 299;
  }

  /**
   * @returns {string}
   */
  get statusText() {
    webidl.assertBranded(this, ResponsePrototype);
    return this[_response].statusMessage;
  }

  /**
   * @returns {Headers}
   */
  get headers() {
    webidl.assertBranded(this, ResponsePrototype);
    return responseHeaders(this);
  }

  /**
   * @returns {Response}
   */
  clone() {
    webidl.assertBranded(this, ResponsePrototype);
    materializeLazyStaticBody(this);
    if (this[_body] && this[_body].unusable()) {
      throw new TypeError("Body is unusable");
    }
    const second = webidl.createBranded(Response);
    const newRes = cloneInnerResponse(this[_response]);
    initializeResponseBase(second, newRes, responseHeaderGuard(this));
    return second;
  }

  [SymbolFor("Deno.privateCustomInspect")](
    inspect: Inspect,
    inspectOptions: unknown,
  ) {
    return inspect(
      createFilteredInspectProxy({
        object: this,
        evaluate: ObjectPrototypeIsPrototypeOf(ResponsePrototype, this),
        keys: [
          "body",
          "bodyUsed",
          "headers",
          "ok",
          "redirected",
          "status",
          "statusText",
          "url",
        ],
      }),
      inspectOptions,
    );
  }
}

webidl.configureInterface(Response);
ObjectDefineProperties(Response, {
  json: { __proto__: null, enumerable: true },
  redirect: { __proto__: null, enumerable: true },
  error: { __proto__: null, enumerable: true },
});
const ResponsePrototype = Response.prototype;
markNotSerializable(ResponsePrototype);
mixinBody(ResponsePrototype, _body, _mimeType);

webidl.converters["Response"] = webidl.createInterfaceConverter(
  "Response",
  ResponsePrototype,
);
const webidlConvertersResponseInit = (webidl.converters["ResponseInit"] =
  webidl.createDictionaryConverter("ResponseInit", [
    {
      key: "status",
      defaultValue: 200,
      converter: webidlConvertersUnsignedShort,
    },
    {
      key: "statusText",
      defaultValue: "",
      converter: webidlConvertersByteString,
    },
    {
      key: "headers",
      converter: webidlConvertersHeadersInit,
    },
  ]));
const webidlConvertersResponseInitFast = (webidl.converters[
  "ResponseInit_fast"
] = function (
  init: unknown,
  prefix?: string,
  context?: string,
  opts?: webidl.ConverterOptions,
): ResponseInitInternal {
  if (init === undefined || init === null) {
    return { status: 200, statusText: "", headers: undefined };
  }
  // Fast path, if not a proxy
  if (typeof init === "object" && !core.isProxy(init)) {
    // Not a proxy fast path
    const dict = init as Record<string, unknown>;
    // Dictionary members are converted in lexicographical order. Convert
    // headers before reading status because header conversion may run user code.
    const headersValue = dict.headers;
    const headers =
      headersValue === undefined
        ? undefined
        : webidlConvertersHeadersInit(
            headersValue,
            prefix,
            context
              ? `'headers' of 'ResponseInit' (${context})`
              : "'headers' of 'ResponseInit'",
            opts,
          );
    const statusValue = dict.status;
    const status =
      statusValue !== undefined
        ? webidlConvertersUnsignedShort(
            statusValue,
            prefix,
            context
              ? `'status' of 'ResponseInit' (${context})`
              : "'status' of 'ResponseInit'",
            opts,
          )
        : 200;
    const statusTextValue = dict.statusText;
    const statusText =
      statusTextValue !== undefined
        ? webidlConvertersByteString(
            statusTextValue,
            prefix,
            context
              ? `'statusText' of 'ResponseInit' (${context})`
              : "'statusText' of 'ResponseInit'",
            opts,
          )
        : "";
    return {
      status,
      statusText,
      headers: headers as ResponseInitInternal["headers"],
    };
  }
  // Slow default path
  return webidlConvertersResponseInit(
    init,
    prefix,
    context,
    opts,
  ) as ResponseInitInternal;
});

/**
 * @param {Response} response
 * @returns {InnerResponse | undefined}
 */
function toInnerResponse(response: Response): InnerResponse | undefined {
  const inner = response[_response];
  if (inner === undefined) {
    return undefined;
  }
  responseHeaderList(response);
  return inner;
}

/**
 * @param {Response} response
 * @returns {InnerResponse | undefined}
 */
function getInnerResponse(response: Response): InnerResponse | undefined {
  return response[_response];
}

/**
 * @param {Response} response
 * @returns {InnerResponse}
 */
function toInnerResponseForDenoServe(response: Response): InnerResponse {
  webidl.assertBranded(response, ResponsePrototype);
  responseHeaderList(response);
  return response[_response];
}

/**
 * @param {Response} response
 * @returns {boolean}
 */
function responseIsError(response: Response): boolean {
  webidl.assertBranded(response, ResponsePrototype);
  return response[_response].type === "error";
}

/**
 * @param {Response} response
 * @returns {boolean}
 */
function responseBodyUsed(response: Response): boolean {
  if (response[_serveFastConsumed]) return true;
  if (
    response[_lazyStaticBody] !== null &&
    response[_lazyStaticBody] !== undefined
  ) {
    return false;
  }
  materializeLazyStaticBody(response);
  const body = response[_response].body;
  if (body !== null) {
    try {
      return body.consumed();
    } catch (_) {
      // Request is closed.
      return true;
    }
  }
  return false;
}

/**
 * @param {InnerResponse} inner
 * @param {"request" | "immutable" | "request-no-cors" | "response" | "none"} guard
 * @returns {Response}
 */
function fromInnerResponse(
  inner: InnerResponse,
  guard: HeadersGuard,
): Response {
  const response = new Response(_brand);
  initializeResponseBase(response, inner, guard);
  return response;
}

export {
  _serveFastBody as serveFastBodyKey,
  _serveFastConsumed as serveFastConsumedKey,
  _serveFastContentType as serveFastContentTypeKey,
  _serveFastHeaderKind as serveFastHeaderKindKey,
  _serveFastStatus as serveFastStatusKey,
  _serveNativeResponse as serveNativeResponseKey,
  abortedNetworkError,
  dropServeNativeResponse,
  fromInnerResponse,
  getInnerResponse,
  networkError,
  newInnerResponse,
  nullBodyStatus,
  redirectStatus,
  Response,
  responseBodyUsed,
  responseIsError,
  ResponsePrototype,
  SERVE_FAST_HEADER_CONTENT_TYPE,
  SERVE_FAST_HEADER_DEFAULT_TEXT,
  SERVE_FAST_HEADER_NONE,
  toInnerResponse,
  toInnerResponseForDenoServe,
  wireHeaderList,
};
