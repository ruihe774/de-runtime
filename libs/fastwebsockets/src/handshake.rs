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

use hyper::Request;
use hyper::Response;
use hyper::StatusCode;
use hyper::body::Incoming;
use hyper::upgrade::Upgraded;

use base64::Engine;
use base64::engine::general_purpose::STANDARD;

use hyper_util::rt::TokioIo;
use tokio::io::AsyncRead;
use tokio::io::AsyncWrite;

use std::future::Future;
use std::pin::Pin;

use crate::Role;
use crate::WebSocket;
use crate::WebSocketError;
use crate::upgrade::header_has_token;
use crate::upgrade::sec_websocket_accept;

/// Perform the client handshake.
///
/// This function is used to perform the client handshake. It takes a hyper
/// executor, a `hyper::Request` and a stream.
pub async fn client<S, E, B>(
  executor: &E,
  request: Request<B>,
  socket: S,
) -> Result<(WebSocket<TokioIo<Upgraded>>, Response<Incoming>), WebSocketError>
where
  S: AsyncRead + AsyncWrite + Send + Unpin + 'static,
  E: hyper::rt::Executor<Pin<Box<dyn Future<Output = ()> + Send>>>,
  B: hyper::body::Body + 'static + Send,
  B::Data: Send,
  B::Error: Into<Box<dyn std::error::Error + Send + Sync>>,
{
  // The key must be known to validate the response (RFC 6455 section 4.1).
  let key = request
    .headers()
    .get("Sec-WebSocket-Key")
    .ok_or(WebSocketError::MissingSecWebSocketKey)?
    .clone();

  let (mut sender, conn) =
    hyper::client::conn::http1::handshake(TokioIo::new(socket)).await?;
  let fut = Box::pin(async move {
    if let Err(e) = conn.with_upgrades().await {
      log::debug!("Error polling connection: {e}");
    }
  });
  executor.execute(fut);

  let mut response = sender.send_request(request).await?;
  verify(&key, &response)?;

  match hyper::upgrade::on(&mut response).await {
    Ok(upgraded) => Ok((
      WebSocket::after_handshake(TokioIo::new(upgraded), Role::Client),
      response,
    )),
    Err(e) => Err(e.into()),
  }
}

/// Generate a random key for the `Sec-WebSocket-Key` header.
pub fn generate_key() -> String {
  // a base64-encoded (see Section 4 of [RFC4648]) value that,
  // when decoded, is 16 bytes in length (RFC 6455)
  let r: [u8; 16] = rand::random();
  STANDARD.encode(r)
}

/// Validates the server's response as RFC 6455 section 4.1 requires. The
/// extensions and subprotocol the server selected are for the caller to check.
fn verify(
  key: &hyper::header::HeaderValue,
  response: &Response<Incoming>,
) -> Result<(), WebSocketError> {
  if response.status() != StatusCode::SWITCHING_PROTOCOLS {
    return Err(WebSocketError::InvalidStatusCode(
      response.status().as_u16(),
    ));
  }

  let headers = response.headers();

  if !header_has_token(headers, hyper::header::UPGRADE, "websocket") {
    return Err(WebSocketError::InvalidUpgradeHeader);
  }

  if !header_has_token(headers, hyper::header::CONNECTION, "upgrade") {
    return Err(WebSocketError::InvalidConnectionHeader);
  }

  let expected = sec_websocket_accept(key.as_bytes());
  let accepted = headers
    .get("Sec-WebSocket-Accept")
    .is_some_and(|v| v.as_bytes().trim_ascii() == expected.as_bytes());
  if !accepted {
    return Err(WebSocketError::InvalidSecWebSocketAccept);
  }

  Ok(())
}
