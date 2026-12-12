// Copyright 2018-2026 the Deno authors. MIT license.

//! Exercise the vendored stream's nonblocking acceptor alert paths in the
//! workspace suite; readiness is deliberately a false positive on every other
//! I/O attempt, and successful writes send only one byte at a time.

use std::future::Future;
use std::future::ready;
use std::io;
use std::io::Cursor;
use std::io::Read;
use std::net::Shutdown;
use std::sync::Arc;
use std::sync::Mutex;
use std::task::Context;
use std::task::Poll;
use std::time::Duration;

use rustls::ClientConfig;
use rustls::ClientConnection;
use rustls::RootCertStore;
use rustls::ServerConfig;
use rustls_tokio_stream::TlsStream;
use rustls_tokio_stream::UnderlyingStream;

#[derive(Debug)]
struct StreamState {
  input: Cursor<Vec<u8>>,
  output: Vec<u8>,
  block_read: bool,
  block_write: bool,
}

#[derive(Debug)]
struct TestStream(Arc<Mutex<StreamState>>);

impl UnderlyingStream for TestStream {
  type StdType = ();

  fn poll_read_ready(&self, _: &mut Context<'_>) -> Poll<io::Result<()>> {
    Poll::Ready(Ok(()))
  }

  fn poll_write_ready(&self, _: &mut Context<'_>) -> Poll<io::Result<()>> {
    Poll::Ready(Ok(()))
  }

  fn try_read(&self, buf: &mut [u8]) -> io::Result<usize> {
    let mut state = self.0.lock().unwrap();
    state.block_read = !state.block_read;
    if !state.block_read {
      return Err(io::ErrorKind::WouldBlock.into());
    }
    let len = buf.len().min(64);
    state.input.read(&mut buf[..len])
  }

  fn try_write(&self, buf: &[u8]) -> io::Result<usize> {
    let mut state = self.0.lock().unwrap();
    state.block_write = !state.block_write;
    if !state.block_write {
      return Err(io::ErrorKind::WouldBlock.into());
    }
    let len = buf.len().min(1);
    state.output.extend_from_slice(&buf[..len]);
    Ok(len)
  }

  fn readable(&self) -> impl Future<Output = io::Result<()>> + Send {
    ready(Ok(()))
  }

  fn writable(&self) -> impl Future<Output = io::Result<()>> + Send {
    ready(Ok(()))
  }

  fn shutdown(&self, _: Shutdown) -> io::Result<()> {
    Ok(())
  }
}

#[tokio::test]
async fn acceptor_alerts_retry_would_block_and_partial_writes() {
  for case in ["provider error", "invalid ClientHello", "incompatible ALPN"] {
    let mut config = ClientConfig::builder_with_provider(Arc::new(
      rustls::crypto::aws_lc_rs::default_provider(),
    ))
    .with_safe_default_protocol_versions()
    .unwrap()
    .with_root_certificates(RootCertStore::empty())
    .with_no_client_auth();
    config.alpn_protocols = vec![b"http/1.1".to_vec()];
    let mut client =
      ClientConnection::new(Arc::new(config), "localhost".try_into().unwrap())
        .unwrap();
    let mut input = Vec::new();
    client.write_tls(&mut input).unwrap();
    if case == "invalid ClientHello" {
      // Skip the record header, handshake header, legacy version, random,
      // session ID and cipher suites to replace the null compression method.
      let cipher_len_offset = 44 + usize::from(input[43]);
      let cipher_len = usize::from(u16::from_be_bytes([
        input[cipher_len_offset],
        input[cipher_len_offset + 1],
      ]));
      let compression_offset = cipher_len_offset + 2 + cipher_len;
      assert_eq!(input[compression_offset], 1);
      input[compression_offset + 1] = 1;
    }
    let state = Arc::new(Mutex::new(StreamState {
      input: Cursor::new(input),
      output: Vec::new(),
      block_read: true,
      block_write: true,
    }));
    let mut server = TlsStream::new_server_side_acceptor(
      TestStream(state.clone()),
      Arc::new(move |_| {
        Box::pin(async move {
          if case == "provider error" {
            return Err(io::ErrorKind::PermissionDenied.into());
          }
          assert_eq!(
            case, "incompatible ALPN",
            "invalid ClientHello reached resolver"
          );
          let cert = rustls::pki_types::CertificateDer::from(
            include_bytes!("testdata/example1_cert.der").to_vec(),
          );
          let key = rustls::pki_types::PrivateKeyDer::try_from(
            include_bytes!("testdata/example1_prikey.der").to_vec(),
          )
          .unwrap();
          let mut config = ServerConfig::builder_with_provider(Arc::new(
            rustls::crypto::aws_lc_rs::default_provider(),
          ))
          .with_safe_default_protocol_versions()
          .unwrap()
          .with_no_client_auth()
          .with_single_cert(vec![cert], key)
          .unwrap();
          config.alpn_protocols = vec![b"h2".to_vec()];
          Ok(Arc::new(config))
        })
      }),
      None,
    );
    let error =
      tokio::time::timeout(Duration::from_secs(5), server.handshake())
        .await
        .expect("acceptor hung")
        .unwrap_err();
    let expected = if case == "provider error" {
      io::ErrorKind::PermissionDenied
    } else {
      io::ErrorKind::InvalidData
    };
    assert_eq!(error.kind(), expected, "{case}: {error}");
    let state = state.lock().unwrap();
    assert!(!state.output.is_empty(), "{case}: missing alert");
    let mut output = Cursor::new(&state.output);
    client.read_tls(&mut output).unwrap();
    let alert = match case {
      "provider error" => rustls::AlertDescription::CloseNotify,
      "invalid ClientHello" => rustls::AlertDescription::IllegalParameter,
      _ => rustls::AlertDescription::NoApplicationProtocol,
    };
    // TLS 1.3 can include ServerHello and encrypt the alert. Have the actual
    // client decode it, which also proves that the record was not truncated.
    assert_eq!(
      client.process_new_packets().unwrap_err(),
      rustls::Error::AlertReceived(alert),
      "{case}"
    );
  }
}
