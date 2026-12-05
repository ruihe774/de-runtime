// Copyright 2018-2026 the Deno authors. MIT license.

import { internals, primordials } from "ext:core/mod.js";
import { op_http_websocket_accept_header } from "ext:core/ops";
const {
  ArrayPrototypeIncludes,
  ArrayPrototypeMap,
  ArrayPrototypePush,
  ObjectFreeze,
  ObjectSetPrototypeOf,
  StringPrototypeCharCodeAt,
  StringPrototypeSplit,
  StringPrototypeToLowerCase,
  StringPrototypeToUpperCase,
  TypeError,
  Symbol,
} = primordials;

const EMPTY_OPTIONS = ObjectFreeze(ObjectSetPrototypeOf({}, null));

import { toInnerRequest } from "ext:deno_fetch/23_request.js";
import {
  fromInnerResponse,
  newInnerResponse,
} from "ext:deno_fetch/23_response.js";
import { setEventTargetData } from "ext:deno_web/02_event.js";

import * as webSocketMod from "ext:deno_websocket/01_websocket.js";
import type { WebSocket } from "ext:deno_websocket/01_websocket.js";
import type { Response } from "ext:deno_fetch/23_response.js";

const _ws: unique symbol = Symbol("[[associated_ws]]") as never;

const websocketCvf = buildCaseInsensitiveCommaValueFinder("websocket");
const upgradeCvf = buildCaseInsensitiveCommaValueFinder("upgrade");

interface UpgradeWebSocketOptions {
  protocol?: string;
  idleTimeout?: number;
}

function upgradeWebSocket(
  request: Parameters<typeof toInnerRequest>[0],
  options: UpgradeWebSocketOptions = EMPTY_OPTIONS,
): { response: Response; socket: WebSocket } {
  // The server (00_serve.ts) installs these on the inner request it creates.
  const inner = toInnerRequest(request) as ReturnType<typeof toInnerRequest> & {
    _wantsUpgrade?: (upgradeType: string) => Promise<number>;
    _throwIfUpgraded(): void;
  };
  if (inner._wantsUpgrade) {
    inner._throwIfUpgraded();
  }
  const upgrade = request.headers.get("upgrade");
  const upgradeHasWebSocketOption = upgrade !== null && websocketCvf(upgrade);
  if (!upgradeHasWebSocketOption) {
    throw new TypeError(
      "Invalid Header: 'upgrade' header must contain 'websocket'",
    );
  }

  const connection = request.headers.get("connection");
  const connectionHasUpgradeOption =
    connection !== null && upgradeCvf(connection);
  if (!connectionHasUpgradeOption) {
    throw new TypeError(
      "Invalid Header: 'connection' header must contain 'Upgrade'",
    );
  }

  const websocketKey = request.headers.get("sec-websocket-key");
  if (websocketKey === null) {
    throw new TypeError(
      "Invalid Header: 'sec-websocket-key' header must be set",
    );
  }

  const accept = op_http_websocket_accept_header(websocketKey);

  const r = newInnerResponse(101);
  r.headerList = [
    ["upgrade", "websocket"],
    ["connection", "Upgrade"],
    ["sec-websocket-accept", accept],
  ];

  const protocolsStr = request.headers.get("sec-websocket-protocol") || "";
  const protocols = StringPrototypeSplit(protocolsStr, ", ");
  if (protocols && options.protocol) {
    if (ArrayPrototypeIncludes(protocols, options.protocol)) {
      ArrayPrototypePush(r.headerList, [
        "sec-websocket-protocol",
        options.protocol,
      ]);
    } else {
      throw new TypeError(
        `Protocol '${options.protocol}' not in the request's protocol list (non negotiable)`,
      );
    }
  }

  const {
    _eventLoop,
    _idleTimeoutDuration,
    _idleTimeoutTimeout,
    _readyState,
    _rid,
    _role,
    _serverHandleIdleTimeout,
    createWebSocketBranded,
    installServerInspector,
    SERVER,
    WebSocket,
  } = webSocketMod;

  const socket = createWebSocketBranded();
  setEventTargetData(socket);
  socket[_role] = SERVER;
  // Nginx timeout is 60s, so default to a lower number: https://github.com/denoland/deno/pull/23985
  socket[_idleTimeoutDuration] = options.idleTimeout ?? 30;
  socket[_idleTimeoutTimeout] = null;

  if (inner._wantsUpgrade) {
    const wsPromise = inner._wantsUpgrade("upgradeWebSocket");

    // Start the upgrade in the background.
    void (async () => {
      try {
        const wsRid = await wsPromise;

        socket[_rid] = wsRid;
        socket[_readyState] = (WebSocket as unknown as { OPEN: number }).OPEN;
        installServerInspector(socket, request.url);
        const event = new Event("open");
        socket.dispatchEvent(event);

        socket[_eventLoop]();
        if (socket[_idleTimeoutDuration]) {
          socket.addEventListener("close", () =>
            clearTimeout(socket[_idleTimeoutTimeout]),
          );
        }
        socket[_serverHandleIdleTimeout]();
      } catch (error) {
        const event = new ErrorEvent("error", { error });
        socket.dispatchEvent(event);
      }
    })();
  }

  const response = fromInnerResponse(r, "response");

  (response as unknown as { [_ws]: unknown })[_ws] = socket;

  return { response, socket };
}

const spaceCharCode = StringPrototypeCharCodeAt(" ", 0);
const tabCharCode = StringPrototypeCharCodeAt("\t", 0);
const commaCharCode = StringPrototypeCharCodeAt(",", 0);

/** Builds a case function that can be used to find a case insensitive
 * value in some text that's separated by commas.
 *
 * This is done because it doesn't require any allocations.
 * @param checkText {string} - The text to find. (ex. "websocket")
 */
function buildCaseInsensitiveCommaValueFinder(checkText: string) {
  const charCodes = ArrayPrototypeMap(
    StringPrototypeSplit(StringPrototypeToLowerCase(checkText), ""),
    (c: string) => [
      StringPrototypeCharCodeAt(c, 0),
      StringPrototypeCharCodeAt(StringPrototypeToUpperCase(c), 0),
    ],
  ) as [number, number][];
  let i: number;
  let char: number;

  /** @param {string} value */
  return function (value: string) {
    for (i = 0; i < value.length; i++) {
      char = StringPrototypeCharCodeAt(value, i);
      skipWhitespace(value);

      if (hasWord(value)) {
        skipWhitespace(value);
        if (i === value.length || char === commaCharCode) {
          return true;
        }
      } else {
        skipUntilComma(value);
      }
    }

    return false;
  };

  /** @param value {string} */
  function hasWord(value: string) {
    for (let j = 0; j < charCodes.length; ++j) {
      const { 0: cLower, 1: cUpper } = charCodes[j]!;
      if (cLower === char || cUpper === char) {
        char = StringPrototypeCharCodeAt(value, ++i);
      } else {
        return false;
      }
    }
    return true;
  }

  /** @param value {string} */
  function skipWhitespace(value: string) {
    while (char === spaceCharCode || char === tabCharCode) {
      char = StringPrototypeCharCodeAt(value, ++i);
    }
  }

  /** @param value {string} */
  function skipUntilComma(value: string) {
    while (char !== commaCharCode && i < value.length) {
      char = StringPrototypeCharCodeAt(value, ++i);
    }
  }
}

// Expose this function for unit tests
internals.buildCaseInsensitiveCommaValueFinder =
  buildCaseInsensitiveCommaValueFinder;

export { _ws, upgradeWebSocket };
