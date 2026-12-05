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

//! End-to-end tests over loopback TCP with hyper on both sides.

use std::future::Future;
use std::net::SocketAddr;
use std::rc::Rc;

use fastwebsockets::FragmentCollector;
use fastwebsockets::Frame;
use fastwebsockets::OpCode;
use fastwebsockets::WebSocket;
use fastwebsockets::WebSocketError;
use fastwebsockets::handshake;
use fastwebsockets::upgrade;
use http_body_util::Empty;
use hyper::Request;
use hyper::Response;
use hyper::body::Bytes;
use hyper::body::Incoming;
use hyper::header::CONNECTION;
use hyper::header::UPGRADE;
use hyper::server::conn::http1;
use hyper::service::service_fn;
use hyper::upgrade::Upgraded;
use hyper_util::rt::TokioIo;
use tokio::net::TcpListener;
use tokio::net::TcpStream;
use tokio::sync::Mutex;

type Result<T> =
  std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;

struct SpawnExecutor;

impl<Fut> hyper::rt::Executor<Fut> for SpawnExecutor
where
  Fut: Future + Send + 'static,
  Fut::Output: Send + 'static,
{
  fn execute(&self, fut: Fut) {
    tokio::spawn(fut);
  }
}

/// Serves `handler` on an ephemeral loopback port.
async fn serve<F, Fut>(handler: F) -> SocketAddr
where
  F: Fn(Request<Incoming>) -> Fut + Clone + Send + 'static,
  Fut: Future<Output = Result<Response<Empty<Bytes>>>> + Send + 'static,
{
  let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
  let addr = listener.local_addr().unwrap();
  tokio::spawn(async move {
    loop {
      let (stream, _) = listener.accept().await.unwrap();
      let handler = handler.clone();
      tokio::spawn(async move {
        let io = TokioIo::new(stream);
        let _ = http1::Builder::new()
          .serve_connection(io, service_fn(handler))
          .with_upgrades()
          .await;
      });
    }
  });
  addr
}

async fn connect(
  addr: SocketAddr,
  client_id: usize,
) -> Result<WebSocket<TokioIo<Upgraded>>> {
  let stream = TcpStream::connect(addr).await?;
  let req = Request::builder()
    .method("GET")
    .uri(format!("http://{addr}/"))
    .header("Host", addr.to_string())
    .header(UPGRADE, "websocket")
    .header(CONNECTION, "upgrade")
    .header("CLIENT-ID", client_id.to_string())
    .header("Sec-WebSocket-Key", handshake::generate_key())
    .header("Sec-WebSocket-Version", "13")
    .body(Empty::<Bytes>::new())?;
  let (ws, _) = handshake::client(&SpawnExecutor, req, stream).await?;
  Ok(ws)
}

#[tokio::test]
async fn text_echo_and_close() {
  async fn handler(
    mut req: Request<Incoming>,
  ) -> Result<Response<Empty<Bytes>>> {
    let (response, fut) = upgrade::upgrade(&mut req)?;
    tokio::spawn(async move {
      let mut ws = fut.await.unwrap();
      ws.write_frame(Frame::text(b"Hello!".to_vec().into()))
        .await
        .unwrap();
      let reply = ws.read_frame().await.unwrap();
      assert_eq!(reply.opcode, OpCode::Text);
      assert_eq!(&*reply.payload, b"Goodbye!");
      ws.write_frame(Frame::close_raw(vec![].into()))
        .await
        .unwrap();
    });
    Ok(response)
  }

  let addr = serve(handler).await;
  let mut ws = connect(addr, 0).await.unwrap();

  let message = ws.read_frame().await.unwrap();
  assert_eq!(message.opcode, OpCode::Text);
  assert_eq!(&*message.payload, b"Hello!");

  ws.write_frame(Frame::text(b"Goodbye!".to_vec().into()))
    .await
    .unwrap();
  let close = ws.read_frame().await.unwrap();
  assert_eq!(close.opcode, OpCode::Close);
}

/// The server sends each client its own id, as one binary frame.
async fn id_server(
  mut req: Request<Incoming>,
) -> Result<Response<Empty<Bytes>>> {
  let (response, fut) = upgrade::upgrade(&mut req)?;
  let client_id: usize =
    req.headers().get("CLIENT-ID").unwrap().to_str()?.parse()?;
  tokio::spawn(async move {
    let mut ws = fut.await.unwrap();
    ws.set_writev(false);
    let mut ws = FragmentCollector::new(ws);
    ws.write_frame(Frame::binary(client_id.to_ne_bytes().as_ref().into()))
      .await
      .unwrap();
  });
  Ok(response)
}

fn check_id(frame: Frame<'_>, client_id: usize) {
  match frame.opcode {
    OpCode::Close => {}
    OpCode::Binary => {
      let n = usize::from_ne_bytes(frame.payload[..].try_into().unwrap());
      assert_eq!(n, client_id);
    }
    _ => panic!("unexpected opcode"),
  }
}

#[tokio::test(flavor = "multi_thread")]
async fn concurrent_clients() {
  let addr = serve(id_server).await;
  let tasks: Vec<_> = (0..20)
    .map(|client_id| {
      tokio::spawn(async move {
        let mut ws = connect(addr, client_id).await.unwrap();
        check_id(ws.read_frame().await.unwrap(), client_id);
      })
    })
    .collect();
  for task in tasks {
    task.await.unwrap();
  }
}

#[tokio::test]
async fn split_clients() {
  let addr = serve(id_server).await;
  for client_id in 0..20 {
    let ws = connect(addr, client_id).await.unwrap();
    let (mut r, w) = ws.split(tokio::io::split);
    let w = Rc::new(Mutex::new(w));
    let frame = r
      .read_frame(&mut move |frame| {
        let w = w.clone();
        async move { w.lock().await.write_frame(frame).await }
      })
      .await
      .unwrap();
    check_id(frame, client_id);
  }
}

/// Answers one handshake request with a canned response.
async fn canned_server(response: &'static str) -> SocketAddr {
  use tokio::io::AsyncReadExt;
  use tokio::io::AsyncWriteExt;

  let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
  let addr = listener.local_addr().unwrap();
  tokio::spawn(async move {
    let (mut stream, _) = listener.accept().await.unwrap();
    let mut buf = [0; 4096];
    let mut n = 0;
    while !buf[..n].windows(4).any(|w| w == b"\r\n\r\n") {
      n += stream.read(&mut buf[n..]).await.unwrap();
    }
    stream.write_all(response.as_bytes()).await.unwrap();
    // Keep the connection open until the client is done with it.
    let _ = stream.read(&mut buf).await;
  });
  addr
}

#[tokio::test]
async fn client_validates_the_response() {
  let cases = [
    (
      "HTTP/1.1 200 OK\r\ncontent-length: 0\r\n\r\n",
      "InvalidStatusCode",
    ),
    (
      "HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\n\r\n",
      "InvalidUpgradeHeader",
    ),
    (
      "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\n\r\n",
      "InvalidConnectionHeader",
    ),
    // No accept header, and one that does not match the key.
    (
      "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: keep-alive, Upgrade\r\n\r\n",
      "InvalidSecWebSocketAccept",
    ),
    (
      "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK+xOo=\r\n\r\n",
      "InvalidSecWebSocketAccept",
    ),
  ];
  for (response, expected) in cases {
    let addr = canned_server(response).await;
    let err = match connect(addr, 0).await {
      Ok(_) => panic!("{expected}: handshake succeeded"),
      Err(e) => e,
    };
    let err = err.downcast::<WebSocketError>().unwrap();
    assert!(
      format!("{err:?}").starts_with(expected),
      "{expected}: {err:?}"
    );
  }
}
