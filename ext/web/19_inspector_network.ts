// Copyright 2018-2026 the Deno authors. MIT license.

// Shared by fetch and WebSocket. Keep the bridge in extension scope rather
// than on Deno[Deno.internal], which user scripts can access.

// @ts-nocheck: not type checked yet
import { core, primordials } from "ext:core/mod.js";
import {
  op_base64_encode_from_buffer,
  op_inspector_emit_network_event,
  op_inspector_network_enabled,
} from "ext:core/ops";
const {
  JSONStringify,
  ObjectAssign,
  TypedArrayPrototypeGetByteLength,
} = primordials;
import { bufferSourceAsUint8Array } from "ext:deno_web/06_streams.js";

function encodeNetworkData(data) {
  if (data == null) return undefined;
  const view = typeof data === "string"
    ? core.encode(data)
    : bufferSourceAsUint8Array(data);
  return op_base64_encode_from_buffer(
    view,
    0,
    TypedArrayPrototypeGetByteLength(view),
  );
}

function emit(eventName, params) {
  op_inspector_emit_network_event(eventName, JSONStringify(params ?? {}));
}

function emitWithData(eventName, params) {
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
function emitFrame(eventName, params) {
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
  requestWillBeSent: (p) => emit("Network.requestWillBeSent", p),
  responseReceived: (p) => emit("Network.responseReceived", p),
  loadingFinished: (p) => emit("Network.loadingFinished", p),
  loadingFailed: (p) => emit("Network.loadingFailed", p),
  dataReceived: (p) => emitWithData("Network.dataReceived", p),
  dataSent: (p) => emitWithData("Network.dataSent", p),
  webSocketCreated: (p) => emit("Network.webSocketCreated", p),
  webSocketWillSendHandshakeRequest: (p) =>
    emit("Network.webSocketWillSendHandshakeRequest", p),
  webSocketHandshakeResponseReceived: (p) =>
    emit("Network.webSocketHandshakeResponseReceived", p),
  webSocketClosed: (p) => emit("Network.webSocketClosed", p),
  webSocketFrameSent: (p) => emitFrame("Network.webSocketFrameSent", p),
  webSocketFrameReceived: (p) => emitFrame("Network.webSocketFrameReceived", p),
  webSocketFrameError: (p) => emit("Network.webSocketFrameError", p),
};

function getInspectorNetwork() {
  return op_inspector_network_enabled() ? network : null;
}

export { getInspectorNetwork };
