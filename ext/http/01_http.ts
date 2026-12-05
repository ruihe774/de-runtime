// Copyright 2018-2026 the Deno authors. MIT license.

import type { Request } from "ext:deno_fetch/23_request.js";
import type { Response } from "ext:deno_fetch/23_response.js";
import { core, primordials } from "ext:core/mod.js";
import {
  op_http_accept,
  op_http_headers,
  op_http_shutdown,
  op_http_start,
  op_http_upgrade_websocket,
  op_http_write,
  op_http_write_headers,
  op_http_write_resource,
} from "ext:core/ops";
const { BadResourcePrototype, InterruptedPrototype, internalRidSymbol } = core;
const {
  ObjectPrototypeIsPrototypeOf,
  SafeSet,
  SafeSetIterator,
  SetPrototypeAdd,
  SetPrototypeDelete,
  StringPrototypeIncludes,
  Symbol,
  SymbolAsyncIterator,
  SymbolDispose,
  TypeError,
  TypedArrayPrototypeGetSymbolToStringTag,
  Uint8Array,
} = primordials;
import { _ws } from "ext:deno_http/02_websocket.js";
import { InnerBody } from "ext:deno_fetch/22_body.js";
import { Event } from "ext:deno_web/02_event.js";
import { BlobPrototype } from "ext:deno_web/09_file.js";
import {
  ResponsePrototype,
  toInnerResponse,
  wireHeaderList,
} from "ext:deno_fetch/23_response.js";
import {
  abortRequest,
  fromInnerRequest,
  newInnerRequest,
} from "ext:deno_fetch/23_request.js";
import * as webSocketMod from "ext:deno_websocket/01_websocket.js";

import {
  getReadableStreamResourceBacking,
  readableStreamClose,
  readableStreamForRid,
  ReadableStreamPrototype,
  releaseReadableStreamResourceBacking,
} from "ext:deno_web/06_streams.js";

const connErrorSymbol: unique symbol = Symbol("connError") as never;

let deleteManagedResource: (self: HttpConn, rid: number) => boolean;

class HttpConn {
  #rid = 0;
  #closed = false;

  // This set holds resource ids of resources
  // that were created during lifecycle of this request.
  // When the connection is closed these resources should be closed
  // as well.
  #managedResources = new SafeSet();

  /** The error that ended the connection, once `nextRequest` has seen one. */
  declare [connErrorSymbol]: Error | undefined;

  static {
    deleteManagedResource = (self: HttpConn, rid: number) =>
      SetPrototypeDelete(self.#managedResources, rid);
  }

  constructor(rid: number) {
    this.#rid = rid;
  }

  /** @returns {number} */
  get rid() {
    return this.#rid;
  }

  /** @returns {Promise<RequestEvent | null>} */
  async nextRequest() {
    let nextRequest;
    try {
      nextRequest = await op_http_accept(this.#rid);
    } catch (error) {
      this.close();
      // A connection error seen here would cause disrupted responses to throw
      // a generic `BadResource` error. Instead store this error and replace
      // those with it.
      this[connErrorSymbol] = error as Error;
      if (
        ObjectPrototypeIsPrototypeOf(BadResourcePrototype, error as object) ||
        ObjectPrototypeIsPrototypeOf(InterruptedPrototype, error as object) ||
        StringPrototypeIncludes((error as Error).message, "connection closed")
      ) {
        return null;
      }
      throw error;
    }
    if (nextRequest == null) {
      // Work-around for servers (deno_std/http in particular) that call
      // `nextRequest()` before upgrading a previous request which has a
      // `connection: upgrade` header.
      // eslint-disable-next-line @typescript-eslint/await-thenable -- yields to the microtask queue on purpose
      await null;

      this.close();
      return null;
    }

    const {
      0: readStreamRid,
      1: writeStreamRid,
      2: method,
      3: url,
    } = nextRequest as [number, number, string, string];
    SetPrototypeAdd(this.#managedResources, readStreamRid);
    SetPrototypeAdd(this.#managedResources, writeStreamRid);

    /** @type {ReadableStream<Uint8Array> | undefined} */
    let body = null;
    // There might be a body, but we don't expose it for GET/HEAD requests.
    // It will be closed automatically once the request has been handled and
    // the response has been sent.
    if (method !== "GET" && method !== "HEAD") {
      body = readableStreamForRid(readStreamRid, false);
    }

    const innerRequest = newInnerRequest(
      method,
      url,
      () => op_http_headers(readStreamRid),
      body !== null ? new InnerBody(body) : null,
      false,
    );
    const request = fromInnerRequest(innerRequest, "immutable");

    const respondWith = createRespondWith(
      this,
      request,
      readStreamRid,
      writeStreamRid,
    );

    return { request, respondWith };
  }

  /** @returns {void} */
  close() {
    if (!this.#closed) {
      this.#closed = true;
      core.tryClose(this.#rid);
      for (const rid of new SafeSetIterator(this.#managedResources)) {
        SetPrototypeDelete(this.#managedResources, rid);
        core.tryClose(rid as number);
      }
    }
  }

  [SymbolDispose]() {
    core.tryClose(this.#rid);
    for (const rid of new SafeSetIterator(this.#managedResources)) {
      SetPrototypeDelete(this.#managedResources, rid);
      core.tryClose(rid as number);
    }
  }

  [SymbolAsyncIterator]() {
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- the returned iterator object's methods need the connection, and they use their own `this`
    const httpConn = this;
    return {
      async next() {
        const reqEvt = await httpConn.nextRequest();
        // Change with caution, current form avoids a v8 deopt
        return { value: reqEvt ?? undefined, done: reqEvt === null };
      },
    };
  }
}

function createRespondWith(
  httpConn: HttpConn,
  request: Request,
  readStreamRid: number,
  writeStreamRid: number,
) {
  return async function respondWith(
    respPromise: Response | PromiseLike<Response>,
  ) {
    try {
      const resp = (await respPromise) as Response;
      if (!ObjectPrototypeIsPrototypeOf(ResponsePrototype, resp)) {
        throw new TypeError(
          "First argument to 'respondWith' must be a Response or a promise resolving to a Response",
        );
      }

      // The Response prototype check above passes for Response-like objects
      // that don't carry the internal slot (e.g. `Object.create(Response.prototype)`
      // or a polyfilled/foreign-realm Response). Reject those here instead of
      // crashing later on `innerResp.body`. Mirrors the Deno.serve guard
      // added in #34416.
      const innerResp = toInnerResponse(resp);
      if (innerResp === undefined) {
        throw new TypeError(
          "First argument to 'respondWith' must be a Response constructed via the Response constructor in this realm",
        );
      }

      // If response body length is known, it will be sent synchronously in a
      // single op, in other case a "response body" resource will be created and
      // we'll be streaming it.
      /** @type {ReadableStream<Uint8Array> | Uint8Array | null} */
      let respBody = null;
      if (innerResp.body !== null) {
        if (innerResp.body.unusable()) {
          throw new TypeError("Body is unusable");
        }
        if (
          ObjectPrototypeIsPrototypeOf(
            ReadableStreamPrototype,
            innerResp.body.streamOrStatic,
          )
        ) {
          if (
            innerResp.body.length === null ||
            ObjectPrototypeIsPrototypeOf(
              BlobPrototype,
              innerResp.body.source as object,
            )
          ) {
            respBody = innerResp.body.stream;
          } else {
            const reader = innerResp.body.stream.getReader();
            const r1 = await reader.read();
            if (r1.done) {
              respBody = new Uint8Array(0);
            } else {
              respBody = r1.value;
              const r2 = await reader.read();
              if (!r2.done) throw new TypeError("Unreachable");
            }
          }
        } else {
          innerResp.body.streamOrStatic.consumed = true;
          respBody = innerResp.body.streamOrStatic.body;
        }
      } else {
        respBody = new Uint8Array(0);
      }
      const isStreamingResponseBody = !(
        typeof respBody === "string" ||
        TypedArrayPrototypeGetSymbolToStringTag(respBody) === "Uint8Array"
      );
      try {
        await op_http_write_headers(
          writeStreamRid,
          innerResp.status ?? 200,
          wireHeaderList(innerResp),
          isStreamingResponseBody ? null : respBody,
        );
      } catch (error) {
        const connError = httpConn[connErrorSymbol];
        if (
          ObjectPrototypeIsPrototypeOf(BadResourcePrototype, error as object) &&
          connError != null
        ) {
          // eslint-disable-next-line no-ex-assign -- rethrows a fresh error of the connection's error class in place of the caught one
          error = new (connError.constructor as ErrorConstructor)(
            connError.message,
          );
        }
        if (
          respBody !== null &&
          ObjectPrototypeIsPrototypeOf(ReadableStreamPrototype, respBody)
        ) {
          await respBody.cancel(error);
        }
        throw error;
      }

      if (isStreamingResponseBody) {
        let success = false;
        if (
          respBody === null ||
          !ObjectPrototypeIsPrototypeOf(ReadableStreamPrototype, respBody)
        ) {
          throw new TypeError("Unreachable");
        }
        const resourceBacking = getReadableStreamResourceBacking(respBody);
        let reader;
        if (resourceBacking) {
          if (respBody.locked) {
            throw new TypeError("ReadableStream is locked");
          }
          reader = respBody.getReader(); // Acquire JS lock.
          try {
            await op_http_write_resource(writeStreamRid, resourceBacking.rid);
            releaseReadableStreamResourceBacking(respBody, resourceBacking);
            readableStreamClose(respBody); // Release JS lock.
            success = true;
          } catch (error) {
            const connError = httpConn[connErrorSymbol];
            if (
              ObjectPrototypeIsPrototypeOf(
                BadResourcePrototype,
                error as object,
              ) &&
              connError != null
            ) {
              // eslint-disable-next-line no-ex-assign -- rethrows a fresh error of the connection's error class in place of the caught one
              error = new (connError.constructor as ErrorConstructor)(
                connError.message,
              );
            }
            await reader.cancel(error);
            throw error;
          }
        } else {
          reader = respBody.getReader();
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            if (
              TypedArrayPrototypeGetSymbolToStringTag(value) !== "Uint8Array"
            ) {
              await reader.cancel(new TypeError("Value not a Uint8Array"));
              break;
            }
            try {
              await op_http_write(writeStreamRid, value);
            } catch (error) {
              const connError = httpConn[connErrorSymbol];
              if (
                ObjectPrototypeIsPrototypeOf(
                  BadResourcePrototype,
                  error as object,
                ) &&
                connError != null
              ) {
                // eslint-disable-next-line no-ex-assign -- rethrows a fresh error of the connection's error class in place of the caught one
                error = new (connError.constructor as ErrorConstructor)(
                  connError.message,
                );
              }
              await reader.cancel(error);
              throw error;
            }
          }
          success = true;
        }

        if (success) {
          try {
            await op_http_shutdown(writeStreamRid);
          } catch (error) {
            await reader.cancel(error);
            throw error;
          }
        }
      }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the server WebSocket: its internal slots are keyed by symbols that its class does not declare
      const ws = (resp as unknown as { [_ws]?: any })[_ws];
      if (ws) {
        const {
          _eventLoop,
          _idleTimeoutDuration,
          _idleTimeoutTimeout,
          _protocol,
          _readyState,
          _rid,
          _role,
          _serverHandleIdleTimeout,
          SERVER,
        } = webSocketMod;
        const wsRid = await op_http_upgrade_websocket(readStreamRid);
        ws[_rid] = wsRid;
        ws[_protocol] = resp.headers.get("sec-websocket-protocol");

        httpConn.close();

        ws[_readyState] = 1; // WebSocket.OPEN
        ws[_role] = SERVER;
        const event = new Event("open");
        ws.dispatchEvent(event);

        ws[_eventLoop]();
        if (ws[_idleTimeoutDuration]) {
          ws.addEventListener("close", () =>
            clearTimeout(ws[_idleTimeoutTimeout]),
          );
        }
        ws[_serverHandleIdleTimeout]();
      }
    } catch (error) {
      abortRequest(request);
      throw error;
    } finally {
      if (deleteManagedResource(httpConn, readStreamRid)) {
        core.tryClose(readStreamRid);
      }
      if (deleteManagedResource(httpConn, writeStreamRid)) {
        core.tryClose(writeStreamRid);
      }
    }
  };
}

function serveHttp(conn: Record<symbol, number>) {
  const rid = op_http_start(conn[internalRidSymbol]!);
  return new HttpConn(rid);
}

export { HttpConn, serveHttp };
