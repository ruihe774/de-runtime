// Copyright 2018-2026 the Deno authors. MIT license.

// Shared by fetch and WebSocket. Keep the bridge in extension scope rather
// than on Deno[Deno.internal], which user scripts can access.

import { core, primordials } from "ext:core/mod.js";
import {
  op_base64_encode_from_buffer,
  op_inspector_emit_network_event,
  op_inspector_network_enabled,
} from "ext:core/ops";
const { JSONStringify, ObjectAssign, TypedArrayPrototypeGetByteLength } =
  primordials;
import { bufferSourceAsUint8Array } from "ext:deno_web/06_streams.js";

interface NetworkParams {
  data?: unknown;
  response?: { payloadData?: unknown; [key: string]: unknown };
  [key: string]: unknown;
}

function encodeNetworkData(data: unknown): string | undefined {
  if (data == null) return undefined;
  const view =
    typeof data === "string"
      ? core.encode(data)
      : bufferSourceAsUint8Array(data as ArrayBufferView | ArrayBuffer);
  return op_base64_encode_from_buffer(
    view,
    0,
    TypedArrayPrototypeGetByteLength(view),
  );
}

function emit(eventName: string, params?: NetworkParams) {
  op_inspector_emit_network_event(eventName, JSONStringify(params ?? {}));
}

function emitWithData(eventName: string, params?: NetworkParams) {
  if (!op_inspector_network_enabled()) return;
  if (params && params.data !== undefined) {
    const encoded = encodeNetworkData(params.data);
    if (encoded !== params.data) {
      params = ObjectAssign({ __proto__: null }, params, { data: encoded });
    }
  }
  emit(eventName, params);
}

// CDP's `webSocketFrameSent`/`webSocketFrameReceived` carry the payload
// inside `params.response.payloadData`. Text frames go through as-is, binary
// frames must be base64-encoded (DevTools uses `opcode` to decide how to
// render the panel - 1=text, 2=binary).
function emitFrame(eventName: string, params: NetworkParams) {
  const payload = params?.response?.payloadData;
  if (payload != null && typeof payload !== "string") {
    params = ObjectAssign({ __proto__: null }, params, {
      response: ObjectAssign({ __proto__: null }, params.response, {
        payloadData: encodeNetworkData(payload),
      }),
    });
  }
  emit(eventName, params);
}

let networkRequestIdCounter = 0;
const network = {
  isEnabled: op_inspector_network_enabled,
  nextRequestId: () => `network-event-${++networkRequestIdCounter}`,
  requestWillBeSent: (p: NetworkParams) => emit("Network.requestWillBeSent", p),
  responseReceived: (p: NetworkParams) => emit("Network.responseReceived", p),
  loadingFinished: (p: NetworkParams) => emit("Network.loadingFinished", p),
  loadingFailed: (p: NetworkParams) => emit("Network.loadingFailed", p),
  dataReceived: (p: NetworkParams) => emitWithData("Network.dataReceived", p),
  dataSent: (p: NetworkParams) => emitWithData("Network.dataSent", p),
  webSocketCreated: (p: NetworkParams) => emit("Network.webSocketCreated", p),
  webSocketWillSendHandshakeRequest: (p: NetworkParams) =>
    emit("Network.webSocketWillSendHandshakeRequest", p),
  webSocketHandshakeResponseReceived: (p: NetworkParams) =>
    emit("Network.webSocketHandshakeResponseReceived", p),
  webSocketClosed: (p: NetworkParams) => emit("Network.webSocketClosed", p),
  webSocketFrameSent: (p: NetworkParams) =>
    emitFrame("Network.webSocketFrameSent", p),
  webSocketFrameReceived: (p: NetworkParams) =>
    emitFrame("Network.webSocketFrameReceived", p),
  webSocketFrameError: (p: NetworkParams) =>
    emit("Network.webSocketFrameError", p),
};

function getInspectorNetwork() {
  return op_inspector_network_enabled() ? network : null;
}

export { getInspectorNetwork };
