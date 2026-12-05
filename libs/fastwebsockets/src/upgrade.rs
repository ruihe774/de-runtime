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
pub(crate) fn sec_websocket_accept(key: &[u8]) -> String {
  let mut ctx = digest::Context::new(&digest::SHA1_FOR_LEGACY_USE_ONLY);
  ctx.update(key);
  ctx.update(b"258EAFA5-E914-47DA-95CA-C5AB0DC85B11"); // magic string
  STANDARD.encode(ctx.finish())
}

/// Whether any of the comma-separated tokens of the header's values is an ASCII
/// case-insensitive match for `token`.
pub(crate) fn header_has_token(
  headers: &hyper::HeaderMap,
  name: hyper::header::HeaderName,
  token: &str,
) -> bool {
  headers.get_all(name).iter().any(|value| {
    value
      .as_bytes()
      .split(|&c| c == b',')
      .any(|t| t.trim_ascii().eq_ignore_ascii_case(token.as_bytes()))
  })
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
/// This function validates the request as RFC 6455 section 4.2.1 requires: a
/// GET over HTTP/1.1 or later with `Connection: Upgrade`, `Upgrade: websocket`,
/// a `Sec-WebSocket-Key` that is a base64-encoded 16-byte value and
/// `Sec-WebSocket-Version: 13`. It does not inspect the `Origin`,
/// `Sec-WebSocket-Protocol` or `Sec-WebSocket-Extensions` headers; do that
/// before calling this function and modify the response headers accordingly.
pub fn upgrade<B>(
  request: &mut Request<B>,
) -> Result<(Response<Empty<Bytes>>, UpgradeFut), WebSocketError> {
  if request.method() != hyper::Method::GET {
    return Err(WebSocketError::InvalidMethod);
  }
  if request.version() < hyper::Version::HTTP_11 {
    return Err(WebSocketError::InvalidHttpVersion);
  }
  if !header_has_token(request.headers(), hyper::header::CONNECTION, "upgrade")
  {
    return Err(WebSocketError::InvalidConnectionHeader);
  }
  if !header_has_token(request.headers(), hyper::header::UPGRADE, "websocket") {
    return Err(WebSocketError::InvalidUpgradeHeader);
  }
  let key = request
    .headers()
    .get("Sec-WebSocket-Key")
    .ok_or(WebSocketError::MissingSecWebSocketKey)?;
  if !STANDARD
    .decode(key.as_bytes())
    .is_ok_and(|decoded| decoded.len() == 16)
  {
    return Err(WebSocketError::InvalidSecWebSocketKey);
  }
  if request
    .headers()
    .get("Sec-WebSocket-Version")
    .map(|v| v.as_bytes().trim_ascii())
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

  fn valid_request() -> hyper::http::request::Builder {
    Request::builder()
      .method("GET")
      .version(hyper::Version::HTTP_11)
      .header("Connection", "keep-alive, Upgrade")
      .header("Upgrade", "WebSocket")
      .header("Sec-WebSocket-Key", "dGhlIHNhbXBsZSBub25jZQ==")
      .header("Sec-WebSocket-Version", "13")
  }

  fn rejection(builder: hyper::http::request::Builder) -> WebSocketError {
    match upgrade(&mut builder.body(()).unwrap()) {
      Ok(_) => panic!("request was accepted"),
      Err(e) => e,
    }
  }

  #[tokio::test]
  async fn accepts_valid_request() {
    let (response, _) =
      upgrade(&mut valid_request().body(()).unwrap()).unwrap();
    assert_eq!(response.status(), hyper::StatusCode::SWITCHING_PROTOCOLS);
    assert_eq!(
      response.headers()["Sec-WebSocket-Accept"],
      "s3pPLMBiTxaQ9kYGzzhZRbK+xOo="
    );
  }

  #[test]
  fn rejects_invalid_requests() {
    use WebSocketError::*;
    assert!(matches!(
      rejection(valid_request().method("POST")),
      InvalidMethod
    ));
    assert!(matches!(
      rejection(valid_request().version(hyper::Version::HTTP_10)),
      InvalidHttpVersion
    ));
    let no = |name| {
      let mut req = valid_request().body(()).unwrap();
      req.headers_mut().remove(name);
      match upgrade(&mut req) {
        Ok(_) => panic!("request was accepted"),
        Err(e) => e,
      }
    };
    assert!(matches!(no("Connection"), InvalidConnectionHeader));
    assert!(matches!(no("Upgrade"), InvalidUpgradeHeader));
    assert!(matches!(no("Sec-WebSocket-Key"), MissingSecWebSocketKey));
    assert!(matches!(
      no("Sec-WebSocket-Version"),
      InvalidSecWebsocketVersion
    ));
    for key in ["", "not base64!", "dGhlIHNhbXBsZQ=="] {
      let req = valid_request().header("Sec-WebSocket-Key", key);
      // `header` appends: build the request by hand to replace the key.
      let mut req = req.body(()).unwrap();
      req
        .headers_mut()
        .insert("Sec-WebSocket-Key", key.parse().unwrap());
      assert!(
        matches!(upgrade(&mut req), Err(InvalidSecWebSocketKey)),
        "key {key:?}"
      );
    }
    assert!(matches!(
      rejection(
        Request::builder()
          .header("Sec-WebSocket-Version", "12")
          .header("Connection", "Upgrade")
          .header("Upgrade", "websocket")
          .header("Sec-WebSocket-Key", "dGhlIHNhbXBsZSBub25jZQ==")
      ),
      InvalidSecWebsocketVersion
    ));
  }

  #[tokio::test]
  async fn version_ignores_surrounding_whitespace() {
    let mut req = valid_request().body(()).unwrap();
    req
      .headers_mut()
      .insert("Sec-WebSocket-Version", " 13\t".parse().unwrap());
    assert!(upgrade(&mut req).is_ok());
  }

  #[test]
  fn header_tokens() {
    let mut h = hyper::HeaderMap::new();
    h.append("Connection", "keep-alive,  UPGRADE ".parse().unwrap());
    h.append("Connection", "close".parse().unwrap());
    assert!(header_has_token(&h, hyper::header::CONNECTION, "upgrade"));
    assert!(header_has_token(&h, hyper::header::CONNECTION, "close"));
    assert!(!header_has_token(&h, hyper::header::CONNECTION, "upgrad"));
    assert!(!header_has_token(&h, hyper::header::UPGRADE, "upgrade"));
  }

  #[test]
  fn accept_key_rfc6455_example() {
    assert_eq!(
      sec_websocket_accept(b"dGhlIHNhbXBsZSBub25jZQ=="),
      "s3pPLMBiTxaQ9kYGzzhZRbK+xOo="
    );
  }
}
