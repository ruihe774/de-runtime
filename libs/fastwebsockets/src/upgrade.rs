// Port of hyper_tunstenite for fastwebsockets.
// https://github.com/de-vri-es/hyper-tungstenite-rs
//
// Copyright 2021, Maarten de Vries maarten@de-vri.es
// BSD 2-Clause "Simplified" License
//
// Copyright 2023 Divy Srivastava <dj.srivastava23@gmail.com>
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
// http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

use std::pin::Pin;
use std::task::Context;
use std::task::Poll;

use aws_lc_rs::digest;
use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use http_body_util::Empty;
use hyper::Request;
use hyper::Response;
use hyper::body::Bytes;
use hyper_util::rt::TokioIo;

use crate::Role;
use crate::WebSocket;
use crate::WebSocketError;

/// The `Sec-WebSocket-Accept` value for a `Sec-WebSocket-Key` (RFC 6455
/// section 4.2.2). SHA-1 is mandated by the protocol; it is not used for
/// security here.
fn sec_websocket_accept(key: &[u8]) -> String {
  let mut ctx = digest::Context::new(&digest::SHA1_FOR_LEGACY_USE_ONLY);
  ctx.update(key);
  ctx.update(b"258EAFA5-E914-47DA-95CA-C5AB0DC85B11"); // magic string
  STANDARD.encode(ctx.finish())
}

/// A future that resolves to a websocket stream when the associated HTTP
/// upgrade completes.
#[derive(Debug)]
pub struct UpgradeFut {
  inner: hyper::upgrade::OnUpgrade,
}

/// Try to upgrade a received `hyper::Request` to a websocket connection.
///
/// The function returns a HTTP response and a future that resolves to the
/// websocket stream. The response body *MUST* be sent to the client before the
/// future can be resolved.
///
/// This functions checks the `Sec-WebSocket-Key` and `Sec-WebSocket-Version`
/// headers. It does not inspect the `Connection`, `Upgrade`, `Origin`,
/// `Sec-WebSocket-Protocol` or `Sec-WebSocket-Extensions` headers; do that
/// before calling this function and modify the response headers accordingly.
pub fn upgrade<B>(
  request: &mut Request<B>,
) -> Result<(Response<Empty<Bytes>>, UpgradeFut), WebSocketError> {
  let key = request
    .headers()
    .get("Sec-WebSocket-Key")
    .ok_or(WebSocketError::MissingSecWebSocketKey)?;
  if request
    .headers()
    .get("Sec-WebSocket-Version")
    .map(|v| v.as_bytes())
    != Some(b"13")
  {
    return Err(WebSocketError::InvalidSecWebsocketVersion);
  }

  let response = Response::builder()
    .status(hyper::StatusCode::SWITCHING_PROTOCOLS)
    .header(hyper::header::CONNECTION, "upgrade")
    .header(hyper::header::UPGRADE, "websocket")
    .header("Sec-WebSocket-Accept", sec_websocket_accept(key.as_bytes()))
    .body(Empty::new())
    .expect("bug: failed to build response");

  let stream = UpgradeFut {
    inner: hyper::upgrade::on(request),
  };

  Ok((response, stream))
}

impl std::future::Future for UpgradeFut {
  type Output =
    Result<WebSocket<TokioIo<hyper::upgrade::Upgraded>>, WebSocketError>;

  fn poll(mut self: Pin<&mut Self>, cx: &mut Context) -> Poll<Self::Output> {
    // `OnUpgrade` is `Unpin`, so no pin projection is needed.
    let upgraded = std::task::ready!(Pin::new(&mut self.inner).poll(cx));
    Poll::Ready(Ok(WebSocket::after_handshake(
      TokioIo::new(upgraded?),
      Role::Server,
    )))
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn accept_key_rfc6455_example() {
    assert_eq!(
      sec_websocket_accept(b"dGhlIHNhbXBsZSBub25jZQ=="),
      "s3pPLMBiTxaQ9kYGzzhZRbK+xOo="
    );
  }
}
