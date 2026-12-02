// Copyright 2018-2026 the Deno authors. MIT license.

use std::cell::RefCell;
use std::rc::Rc;

use deno_core::JsRuntimeInspector;
use deno_core::OpState;
use deno_core::op2;
use deno_core::serde_json;
use deno_core::serde_json::Value;
use deno_core::serde_json::json;
use deno_core::v8;

/// Present only in isolates registered with the external inspector.
pub struct InspectorNetwork(pub Rc<JsRuntimeInspector>);

#[op2(fast)]
pub fn op_inspector_network_enabled(state: &OpState) -> bool {
  state
    .try_borrow::<InspectorNetwork>()
    .is_some_and(|inspector| inspector.0.has_network_subscribers())
}

#[op2(nofast, reentrant)]
pub fn op_inspector_emit_network_event(
  state: Rc<RefCell<OpState>>,
  scope: &mut v8::PinScope<'_, '_>,
  #[string] event: &str,
  #[string] params: &str,
) {
  let inspector = state
    .borrow()
    .try_borrow::<InspectorNetwork>()
    .map(|network| network.0.clone());
  let Some(inspector) = inspector else {
    return;
  };
  if !inspector.has_network_subscribers() {
    return;
  }

  let required_object = match event {
    "Network.requestWillBeSent" => Some("request"),
    "Network.responseReceived"
    | "Network.webSocketFrameSent"
    | "Network.webSocketFrameReceived"
    | "Network.webSocketHandshakeResponseReceived" => Some("response"),
    "Network.webSocketWillSendHandshakeRequest" => Some("request"),
    "Network.loadingFinished"
    | "Network.loadingFailed"
    | "Network.dataReceived"
    | "Network.dataSent"
    | "Network.webSocketCreated"
    | "Network.webSocketClosed"
    | "Network.webSocketFrameError" => None,
    _ => return,
  };
  let Ok(mut params) =
    serde_json::from_str::<serde_json::Map<String, Value>>(params)
  else {
    return;
  };
  if !params.get("requestId").is_some_and(Value::is_string)
    || required_object
      .is_some_and(|key| !params.get(key).is_some_and(Value::is_object))
  {
    return;
  }
  if matches!(
    event,
    "Network.requestWillBeSent" | "Network.webSocketCreated"
  ) {
    params.insert("initiator".into(), capture_initiator(scope));
  }
  inspector.emit_network_event(event, Value::Object(params));
}

fn capture_initiator(scope: &mut v8::PinScope<'_, '_>) -> Value {
  let Some(trace) = v8::StackTrace::current_stack_trace(scope, 10) else {
    return json!({ "type": "other" });
  };
  let call_frames: Vec<_> = (0..trace.get_frame_count())
    .filter_map(|i| {
      let frame = trace.get_frame(scope, i)?;
      let url = frame
        .get_script_name(scope)
        .map(|name| name.to_rust_string_lossy(scope))
        .unwrap_or_default();
      if url.starts_with("ext:") {
        return None;
      }
      let function_name = frame
        .get_function_name(scope)
        .map(|name| name.to_rust_string_lossy(scope))
        .unwrap_or_default();
      Some(json!({
        "functionName": function_name,
        "scriptId": frame.get_script_id().to_string(),
        "url": url,
        "lineNumber": frame.get_line_number().saturating_sub(1),
        "columnNumber": frame.get_column().saturating_sub(1),
      }))
    })
    .collect();
  if call_frames.is_empty() {
    json!({ "type": "other" })
  } else {
    json!({ "type": "script", "stack": { "callFrames": call_frames } })
  }
}
