// Copyright 2018-2026 the Deno authors. MIT license.

import { core, primordials } from "ext:core/mod.js";

import {
  op_ws_check_permission_and_cancel_handle,
  op_ws_close,
  op_ws_create,
  op_ws_get_buffer,
  op_ws_get_buffer_as_string,
  op_ws_get_error,
  op_ws_next_event,
  op_ws_send_binary_async,
  op_ws_send_text_async,
} from "ext:core/ops";
const {
  ArrayPrototypeJoin,
  ArrayPrototypeMap,
  DateNow,
  ObjectPrototypeIsPrototypeOf,
  PromisePrototypeCatch,
  PromisePrototypeThen,
  SafeSet,
  SetPrototypeGetSize,
  StringPrototypeEndsWith,
  StringPrototypeToLowerCase,
  Symbol,
  SymbolFor,
  TypeError,
  TypedArrayPrototypeGetByteLength,
  TypedArrayPrototypeGetSymbolToStringTag,
} = primordials;

import * as webidl from "ext:deno_webidl/00_webidl.js";
import { createFilteredInspectProxy } from "ext:deno_web/00_inspect_proxy.js";
import { Deferred, writableStreamClose } from "ext:deno_web/06_streams.js";
import type {
  ReadableStream as ReadableStreamClass,
  ReadableStreamDefaultController,
  WritableStream as WritableStreamClass,
} from "ext:deno_web/06_streams.js";
import type { HeadersInit } from "ext:deno_fetch/20_headers.js";
import type { URL as URLClass } from "ext:deno_web/00_url.js";
import type { AbortSignal } from "ext:deno_web/03_abort_signal.js";
import { DOMException } from "ext:deno_web/01_dom_exception.js";
import { add, remove } from "ext:deno_web/03_abort_signal.js";
import {
  fillHeaders,
  headerListFromHeaders,
  headersFromHeaderList,
} from "ext:deno_fetch/20_headers.js";

/** The options `new WebSocketStream(url, options)` takes. */
interface WebSocketStreamOptions {
  /** The sub-protocols to offer. */
  protocols?: string[];
  signal?: AbortSignal;
  headers?: HeadersInit;
}

/** What `WebSocketStream.opened` resolves with once the connection is up. */
interface WebSocketOpenInfo {
  readable: ReadableStreamClass<string | Uint8Array>;
  writable: WritableStreamClass<string | ArrayBuffer | ArrayBufferView>;
  /** The extensions the server selected. */
  extensions: string;
  /** The sub-protocol the server selected. */
  protocol: string;
}

/** The converted `WebSocketStreamOptions` dictionary. */
interface ConvertedWebSocketStreamOptions {
  protocols: string[];
  signal?: AbortSignal;
  headers?: [string, string][] | Record<string, string>;
}

/** What `WebSocketStream.close` and `new WebSocketError` take, and what `WebSocketStream.closed` resolves with. */
interface WebSocketCloseInfo {
  closeCode?: number | null | undefined;
  reason?: string | undefined;
}

webidl.converters.WebSocketStreamOptions = webidl.createDictionaryConverter(
  "WebSocketStreamOptions",
  [
    {
      key: "protocols",
      converter: webidl.converters["sequence<USVString>"],
      get defaultValue() {
        return [];
      },
    },
    {
      key: "signal",
      converter: webidl.converters.AbortSignal,
    },
    {
      key: "headers",
      converter: webidl.converters.HeadersInit,
    },
  ],
);
webidl.converters.WebSocketCloseInfo = webidl.createDictionaryConverter(
  "WebSocketCloseInfo",
  [
    {
      key: "closeCode",
      converter: (
        V: unknown,
        prefix?: string,
        context?: string,
        opts?: webidl.ConverterOptions,
      ) =>
        webidl.converters["unsigned short"](V, prefix, context, {
          ...opts,
          enforceRange: true,
        }),
    },
    {
      key: "reason",
      converter: webidl.converters.USVString,
      defaultValue: "",
    },
  ],
);

const CLOSE_RESPONSE_TIMEOUT = 5000;

declare const customInspectSym: unique symbol;
const customInspect: typeof customInspectSym = SymbolFor(
  "Deno.privateCustomInspect",
) as unknown as typeof customInspectSym;

declare const _ridSym: unique symbol;
const _rid: typeof _ridSym = Symbol("[[rid]]") as unknown as typeof _ridSym;
declare const _urlSym: unique symbol;
const _url: typeof _urlSym = Symbol("[[url]]") as unknown as typeof _urlSym;
declare const _openedSym: unique symbol;
const _opened: typeof _openedSym = Symbol(
  "[[opened]]",
) as unknown as typeof _openedSym;
declare const _closedSym: unique symbol;
const _closed: typeof _closedSym = Symbol(
  "[[closed]]",
) as unknown as typeof _closedSym;
declare const _earlyCloseSym: unique symbol;
const _earlyClose: typeof _earlyCloseSym = Symbol(
  "[[earlyClose]]",
) as unknown as typeof _earlyCloseSym;
declare const _closeSentSym: unique symbol;
const _closeSent: typeof _closeSentSym = Symbol(
  "[[closeSent]]",
) as unknown as typeof _closeSentSym;
class WebSocketStream {
  [_rid]!: number;

  [_url]!: string;
  declare [webidl.brand]: typeof webidl.brand;
  get url() {
    webidl.assertBranded(this, WebSocketStreamPrototype);
    return this[_url];
  }

  constructor(
    urlInput: string | URLClass,
    rawOptions?: WebSocketStreamOptions,
  ) {
    this[webidl.brand] = webidl.brand;
    const prefix = "Failed to construct 'WebSocketStream'";
    webidl.requiredArguments(arguments.length, 1, prefix);
    const url: string = webidl.converters.USVString(
      urlInput,
      prefix,
      "Argument 1",
    );
    const options: ConvertedWebSocketStreamOptions =
      webidl.converters.WebSocketStreamOptions(
        rawOptions,
        prefix,
        "Argument 2",
      );

    const wsURL = new URL(url);

    if (wsURL.protocol !== "ws:" && wsURL.protocol !== "wss:") {
      throw new DOMException(
        "Only ws & wss schemes are allowed in a WebSocket URL.",
        "SyntaxError",
      );
    }

    if (wsURL.hash !== "" || StringPrototypeEndsWith(wsURL.href, "#")) {
      throw new DOMException(
        "Fragments are not allowed in a WebSocket URL.",
        "SyntaxError",
      );
    }

    this[_url] = wsURL.href;

    if (
      options.protocols.length !==
      SetPrototypeGetSize(
        new SafeSet(
          ArrayPrototypeMap(options.protocols, (p) =>
            StringPrototypeToLowerCase(p),
          ),
        ),
      )
    ) {
      throw new DOMException(
        "Can't supply multiple times the same protocol.",
        "SyntaxError",
      );
    }

    const headers = headersFromHeaderList([], "request");
    if (options.headers !== undefined) {
      fillHeaders(headers, options.headers);
    }

    const cancelRid = op_ws_check_permission_and_cancel_handle(
      "WebSocketStream.abort()",
      this[_url],
      true,
    )!; // non-null: a cancel handle was requested

    if (options.signal?.aborted) {
      core.close(cancelRid);
      const err = options.signal.reason;
      this[_opened].reject(err);
      this[_closed].reject(err);
    } else {
      const abort = () => {
        core.close(cancelRid);
      };
      options.signal?.[add](abort);
      void PromisePrototypeThen(
        op_ws_create(
          "new WebSocketStream()",
          this[_url],
          options.protocols ? ArrayPrototypeJoin(options.protocols, ", ") : "",
          cancelRid,
          headerListFromHeaders(headers),
          undefined,
          false,
        ),
        (create) => {
          options.signal?.[remove](abort);
          if (this[_earlyClose]) {
            void PromisePrototypeThen(
              op_ws_close(create.rid),
              () => {
                void PromisePrototypeThen(
                  (async () => {
                    while (true) {
                      const kind = await op_ws_next_event(create.rid);

                      if (kind > 5) {
                        /* close */
                        break;
                      }
                    }
                  })(),
                  () => {
                    const err = new WebSocketError("Closed while connecting");
                    this[_opened].reject(err);
                    this[_closed].reject(err);
                  },
                );
              },
              () => {
                const err = new WebSocketError("Closed while connecting");
                this[_opened].reject(err);
                this[_closed].reject(err);
              },
            );
          } else {
            this[_rid] = create.rid;

            const writable = new WritableStream<
              string | ArrayBuffer | ArrayBufferView
            >({
              write: async (chunk: unknown) => {
                if (typeof chunk === "string") {
                  await op_ws_send_text_async(this[_rid], chunk);
                } else if (
                  TypedArrayPrototypeGetSymbolToStringTag(chunk) ===
                  "Uint8Array"
                ) {
                  await op_ws_send_binary_async(
                    this[_rid],
                    chunk as Uint8Array,
                  );
                } else {
                  throw new TypeError(
                    "A chunk may only be either a string or an Uint8Array",
                  );
                }
              },
              close: async () => {
                this.close();
                await this.closed;
              },
              abort: async (reason: unknown) => {
                let closeCode: number | null | undefined = null;
                let reasonString: string | undefined = "";

                if (
                  ObjectPrototypeIsPrototypeOf(
                    WebSocketErrorPrototype,
                    reason as object,
                  )
                ) {
                  closeCode = (reason as WebSocketError).closeCode;
                  reasonString = (reason as WebSocketError).reason;
                }

                try {
                  this.close({
                    closeCode,
                    reason: reasonString,
                  });
                } catch (_) {
                  this.close();
                }
                await this.closed;
              },
            });
            const pull = async (
              controller: ReadableStreamDefaultController<string | Uint8Array>,
            ): Promise<void> => {
              // Remember that this pull method may be re-entered before it has completed
              const kind = await op_ws_next_event(this[_rid]);
              switch (kind) {
                case 0:
                  /* string */
                  controller.enqueue(op_ws_get_buffer_as_string(this[_rid])!);
                  break;
                case 1: {
                  /* binary */
                  controller.enqueue(op_ws_get_buffer(this[_rid])!);
                  break;
                }
                case 2: {
                  /* pong */
                  break;
                }
                case 3: {
                  /* error */
                  const err = new WebSocketError(op_ws_get_error(this[_rid]));
                  this[_closed].reject(err);
                  controller.error(err);
                  core.tryClose(this[_rid]);
                  break;
                }
                case 1005: {
                  /* closed */
                  this[_closed].resolve({ closeCode: 1005, reason: "" });
                  core.tryClose(this[_rid]);
                  break;
                }
                default: {
                  /* close */
                  const reason = op_ws_get_error(this[_rid]);
                  this[_closed].resolve({
                    closeCode: kind,
                    reason,
                  });
                  core.tryClose(this[_rid]);
                  break;
                }
              }

              if (
                this[_closeSent].state === "fulfilled" &&
                this[_closed].state === "pending"
              ) {
                if (
                  DateNow() - (await this[_closeSent].promise) <=
                  CLOSE_RESPONSE_TIMEOUT
                ) {
                  return pull(controller);
                }

                const error = op_ws_get_error(this[_rid]);
                this[_closed].reject(new WebSocketError(error));
                core.tryClose(this[_rid]);
              }
            };
            const readable = new ReadableStream({
              start: (
                controller: ReadableStreamDefaultController<
                  string | Uint8Array
                >,
              ) => {
                void PromisePrototypeThen(
                  this.closed,
                  () => {
                    try {
                      controller.close();
                    } catch (_) {
                      // needed to ignore warnings & assertions
                    }
                    try {
                      void PromisePrototypeCatch(
                        writableStreamClose(writable),
                        () => {},
                      );
                    } catch (_) {
                      // needed to ignore warnings & assertions
                    }
                  },
                  () => {
                    // needed to ignore warnings & assertions
                  },
                );

                void PromisePrototypeThen(this[_closeSent].promise, () => {
                  if (this[_closed].state === "pending") {
                    return pull(controller);
                  }
                  return undefined;
                });
              },
              pull,
              cancel: async (reason: unknown) => {
                let closeCode: number | null | undefined = null;
                let reasonString: string | undefined = "";
                if (
                  ObjectPrototypeIsPrototypeOf(
                    WebSocketErrorPrototype,
                    reason as object,
                  )
                ) {
                  closeCode = (reason as WebSocketError).closeCode;
                  reasonString = (reason as WebSocketError).reason;
                }

                try {
                  this.close({
                    closeCode,
                    reason: reasonString,
                  });
                } catch (_) {
                  this.close();
                }
                await this.closed;
              },
            });

            this[_opened].resolve({
              readable,
              writable,
              extensions: create.extensions ?? "",
              protocol: create.protocol ?? "",
            });
          }
        },
        (error: unknown) => {
          let err: unknown = error;
          if (
            ObjectPrototypeIsPrototypeOf(
              core.InterruptedPrototype,
              err as object,
            )
          ) {
            // The signal was aborted.
            err = options.signal!.reason;
          } else {
            core.tryClose(cancelRid);
            err = new WebSocketError((err as Error).message);
          }
          this[_opened].reject(err);
          this[_closed].reject(err);
        },
      );
    }
  }

  [_opened] = new Deferred<WebSocketOpenInfo>();
  get opened() {
    webidl.assertBranded(this, WebSocketStreamPrototype);
    return this[_opened].promise;
  }

  [_earlyClose] = false;
  [_closed] = new Deferred<WebSocketCloseInfo>();
  [_closeSent] = new Deferred<number>();
  get closed() {
    webidl.assertBranded(this, WebSocketStreamPrototype);
    return this[_closed].promise;
  }

  close(rawCloseInfo?: WebSocketCloseInfo) {
    webidl.assertBranded(this, WebSocketStreamPrototype);
    const closeInfo: WebSocketCloseInfo = webidl.converters.WebSocketCloseInfo(
      rawCloseInfo,
      "Failed to execute 'close' on 'WebSocketStream'",
      "Argument 1",
    );

    validateCloseCodeAndReason(closeInfo);

    if (closeInfo.reason && closeInfo.closeCode === null) {
      closeInfo.closeCode = 1000;
    }

    if (this[_opened].state === "pending") {
      this[_earlyClose] = true;
    } else if (this[_closed].state === "pending") {
      void PromisePrototypeThen(
        op_ws_close(this[_rid], closeInfo.closeCode, closeInfo.reason),
        () => {
          setTimeout(() => {
            this[_closeSent].resolve(DateNow());
          }, 0);
        },
        (err: unknown) => {
          this[_rid] && core.tryClose(this[_rid]);
          err = new WebSocketError((err as Error).message);
          this[_closed].reject(err);
        },
      );
    }
  }

  [customInspect](
    inspect: (value: unknown, options: unknown) => unknown,
    inspectOptions: unknown,
  ) {
    return inspect(
      createFilteredInspectProxy({
        object: this,
        evaluate: ObjectPrototypeIsPrototypeOf(WebSocketStreamPrototype, this),
        keys: ["closed", "opened", "url"],
      }),
      inspectOptions,
    );
  }
}
const WebSocketStreamPrototype = WebSocketStream.prototype;

function validateCloseCodeAndReason(closeInfo: WebSocketCloseInfo) {
  if (!closeInfo.closeCode) {
    closeInfo.closeCode = null;
  }

  if (
    closeInfo.closeCode &&
    !(
      closeInfo.closeCode === 1000 ||
      (3000 <= closeInfo.closeCode && closeInfo.closeCode < 5000)
    )
  ) {
    throw new DOMException(
      "The close code must be either 1000 or in the range of 3000 to 4999.",
      "InvalidAccessError",
    );
  }

  const encoder = new TextEncoder();
  if (
    closeInfo.reason &&
    TypedArrayPrototypeGetByteLength(encoder.encode(closeInfo.reason)) > 123
  ) {
    throw new DOMException(
      "The close reason may not be longer than 123 bytes.",
      "SyntaxError",
    );
  }
}

class WebSocketError extends DOMException {
  #closeCode;
  #reason;

  constructor(
    message = "",
    rawInit: WebSocketCloseInfo | undefined = undefined,
  ) {
    super(message, "WebSocketError");
    this[webidl.brand] = webidl.brand;

    const init: WebSocketCloseInfo = webidl.converters["WebSocketCloseInfo"](
      rawInit,
      "Failed to construct 'WebSocketError'",
      "Argument 2",
    );

    validateCloseCodeAndReason(init);

    if (init.reason && init.closeCode === null) {
      init.closeCode = 1000;
    }

    this.#closeCode = init.closeCode;
    this.#reason = init.reason;
  }

  get closeCode() {
    webidl.assertBranded(this, WebSocketErrorPrototype);
    return this.#closeCode;
  }

  get reason() {
    webidl.assertBranded(this, WebSocketErrorPrototype);
    return this.#reason;
  }

  [customInspect](
    inspect: (value: unknown, options: unknown) => unknown,
    inspectOptions: unknown,
  ) {
    return inspect(
      createFilteredInspectProxy({
        object: this,
        evaluate: ObjectPrototypeIsPrototypeOf(WebSocketErrorPrototype, this),
        keys: ["message", "name", "closeCode", "reason"],
      }),
      inspectOptions,
    );
  }
}
webidl.configureInterface(WebSocketError);
const WebSocketErrorPrototype = WebSocketError.prototype;

export { WebSocketError, WebSocketStream };
