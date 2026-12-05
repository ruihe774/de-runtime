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

//! A fast RFC 6455 WebSocket implementation, forked from
//! [denoland/fastwebsockets](https://github.com/denoland/fastwebsockets).
//!
//! [`WebSocket`] wraps a stream that has completed the opening handshake and
//! reads and writes [`Frame`]s. Use [`handshake::client`] to open a client
//! connection and [`upgrade::upgrade`] to accept one on a hyper server.
//!
//! By default frames are returned as they arrive, with FIN possibly unset.
//! [`FragmentCollector`] (or [`FragmentCollectorRead`] for a split socket)
//! joins the fragments of a message and returns it as a single frame.
//!
//! # Protocol errors
//!
//! When a received frame violates the protocol (unmasked client frame, masked
//! server frame, reserved bits, unknown opcode, fragmented or oversized control
//! frame, interleaved or orphaned fragments, invalid UTF-8, a frame or message
//! of 64 MiB or more, a malformed Close frame), `read_frame`
//! returns an error and sends no Close frame: the caller is expected to drop the
//! connection. RFC 6455 section 7.1.7 only says an endpoint SHOULD send a Close
//! frame when failing the connection, and section 5.1 makes the 1002 frame
//! optional (MAY) for masking violations. The one exception is a Close frame
//! with a status code that must not be sent on the wire, which is answered with
//! 1002.
//!
//! _permessage-deflate is not supported._

mod close;
mod error;
mod fragment;
mod frame;
pub mod handshake;
mod mask;
pub mod upgrade;

use std::future::Future;

use bytes::Buf;
use bytes::BytesMut;
use tokio::io::AsyncRead;
use tokio::io::AsyncReadExt;
use tokio::io::AsyncWrite;
use tokio::io::AsyncWriteExt;

pub use crate::error::WebSocketError;
pub use crate::fragment::FragmentCollector;
pub use crate::fragment::FragmentCollectorRead;
pub use crate::frame::Frame;
pub use crate::frame::OpCode;
pub use crate::frame::Payload;

#[derive(Copy, Clone, PartialEq, Eq)]
pub enum Role {
  Server,
  Client,
}

pub(crate) struct WriteHalf {
  role: Role,
  closed: bool,
  vectored: bool,
  write_buffer: Vec<u8>,
}

pub(crate) struct ReadHalf {
  role: Role,
  auto_close: bool,
  auto_pong: bool,
  buffer: BytesMut,
}

/// The read half of a [`WebSocket`] split with [`WebSocket::split`]. It does
/// not collect fragments; wrap it in a [`FragmentCollectorRead`] for that.
pub struct WebSocketRead<S> {
  stream: S,
  read_half: ReadHalf,
}

/// The write half of a [`WebSocket`] split with [`WebSocket::split`].
pub struct WebSocketWrite<S> {
  stream: S,
  write_half: WriteHalf,
}

impl<S> WebSocketRead<S> {
  pub(crate) fn into_parts_internal(self) -> (S, ReadHalf) {
    (self.stream, self.read_half)
  }
}

impl<'f, S> WebSocketWrite<S> {
  pub fn is_closed(&self) -> bool {
    self.write_half.closed
  }

  /// Writes a frame to the stream. See [`WebSocket::write_frame`].
  pub async fn write_frame(
    &mut self,
    frame: Frame<'f>,
  ) -> Result<(), WebSocketError>
  where
    S: AsyncWrite + Unpin,
  {
    self.write_half.write_frame(&mut self.stream, frame).await
  }
}

/// WebSocket protocol implementation over an async stream.
pub struct WebSocket<S> {
  stream: S,
  write_half: WriteHalf,
  read_half: ReadHalf,
}

impl<'f, S> WebSocket<S> {
  /// Creates a new `WebSocket` from a stream that has already completed the
  /// WebSocket handshake.
  pub fn after_handshake(stream: S, role: Role) -> Self
  where
    S: AsyncRead + AsyncWrite + Unpin,
  {
    Self {
      stream,
      write_half: WriteHalf::after_handshake(role),
      read_half: ReadHalf::after_handshake(role),
    }
  }

  /// Splits a [`WebSocket`] into a [`WebSocketRead`] and a
  /// [`WebSocketWrite`]. Note that the read half does not handle fragmented
  /// messages: create a [`FragmentCollectorRead`] over it for that.
  pub fn split<R, W>(
    self,
    split_fn: impl Fn(S) -> (R, W),
  ) -> (WebSocketRead<R>, WebSocketWrite<W>)
  where
    S: AsyncRead + AsyncWrite + Unpin,
    R: AsyncRead + Unpin,
    W: AsyncWrite + Unpin,
  {
    let (stream, read_half, write_half) = self.into_parts_internal();
    let (r, w) = split_fn(stream);
    (
      WebSocketRead {
        stream: r,
        read_half,
      },
      WebSocketWrite {
        stream: w,
        write_half,
      },
    )
  }

  /// Consumes the `WebSocket` and returns the underlying stream.
  #[inline]
  pub fn into_inner(self) -> S {
    self.stream
  }

  pub(crate) fn into_parts_internal(self) -> (S, ReadHalf, WriteHalf) {
    (self.stream, self.read_half, self.write_half)
  }

  /// Sets whether to use vectored writes. This option does not guarantee that
  /// vectored writes will be always used.
  ///
  /// Default: `true`
  pub fn set_writev(&mut self, vectored: bool) {
    self.write_half.vectored = vectored;
  }

  /// Sets whether to automatically close the connection when a close frame is
  /// received. When set to `false`, the application will have to manually send
  /// close frames.
  ///
  /// Default: `true`
  pub fn set_auto_close(&mut self, auto_close: bool) {
    self.read_half.auto_close = auto_close;
  }

  /// Sets whether to automatically send a pong frame when a ping frame is
  /// received.
  ///
  /// Default: `true`
  pub fn set_auto_pong(&mut self, auto_pong: bool) {
    self.read_half.auto_pong = auto_pong;
  }

  /// Writes a frame to the stream. Frames written by a client are masked.
  /// Writing a close frame twice is a no-op, and any other frame after a close
  /// frame is an error.
  pub async fn write_frame(
    &mut self,
    frame: Frame<'f>,
  ) -> Result<(), WebSocketError>
  where
    S: AsyncRead + AsyncWrite + Unpin,
  {
    self.write_half.write_frame(&mut self.stream, frame).await
  }

  /// Reads a frame from the stream.
  ///
  /// This method will unmask the frame payload. For fragmented frames, use
  /// [`FragmentCollector::read_frame`].
  ///
  /// Text frames payload is guaranteed to be valid UTF-8.
  pub async fn read_frame(&mut self) -> Result<Frame<'f>, WebSocketError>
  where
    S: AsyncRead + AsyncWrite + Unpin,
  {
    loop {
      let (res, obligated_send) =
        self.read_half.read_frame_inner(&mut self.stream).await;
      let is_closed = self.write_half.closed;
      if let Some(frame) = obligated_send
        && !is_closed
      {
        self.write_half.write_frame(&mut self.stream, frame).await?;
      }
      if let Some(frame) = res? {
        if is_closed && frame.opcode != OpCode::Close {
          return Err(WebSocketError::ConnectionClosed);
        }
        break Ok(frame);
      }
    }
  }
}

impl<'f, S> WebSocketRead<S> {
  /// Reads a frame from the stream. Frames that must be sent in response
  /// (close, pong) are passed to `send_fn`.
  pub async fn read_frame<R, E>(
    &mut self,
    send_fn: &mut impl FnMut(Frame<'f>) -> R,
  ) -> Result<Frame<'f>, WebSocketError>
  where
    S: AsyncRead + Unpin,
    E: Into<Box<dyn std::error::Error + Send + Sync + 'static>>,
    R: Future<Output = Result<(), E>>,
  {
    loop {
      let (res, obligated_send) =
        self.read_half.read_frame_inner(&mut self.stream).await;
      if let Some(frame) = obligated_send {
        let res = send_fn(frame).await;
        res.map_err(|e| WebSocketError::SendError(e.into()))?;
      }
      if let Some(frame) = res? {
        break Ok(frame);
      }
    }
  }
}

const MAX_HEADER_SIZE: usize = 14;

/// Messages (and frames) of this size or larger are rejected.
pub(crate) const MAX_MESSAGE_SIZE: usize = 64 << 20;

/// Payloads larger than this are written with a vectored write instead of
/// being copied next to the frame header.
const WRITEV_THRESHOLD: usize = 1024;

impl ReadHalf {
  pub(crate) fn after_handshake(role: Role) -> Self {
    let buffer = BytesMut::with_capacity(8192);

    Self {
      role,
      auto_close: true,
      auto_pong: true,
      buffer,
    }
  }

  /// Attempt to read a single frame from from the incoming stream, returning any send obligations if
  /// `auto_close` or `auto_pong` are enabled. Callers to this function are obligated to send the
  /// frame in the latter half of the tuple if one is specified, unless the write half of this socket
  /// has been closed.
  ///
  pub(crate) async fn read_frame_inner<'f, S>(
    &mut self,
    stream: &mut S,
  ) -> (Result<Option<Frame<'f>>, WebSocketError>, Option<Frame<'f>>)
  where
    S: AsyncRead + Unpin,
  {
    let mut frame = match self.parse_frame_header(stream).await {
      Ok(frame) => frame,
      Err(e) => return (Err(e), None),
    };

    if self.role == Role::Server {
      frame.unmask();
    }

    match frame.opcode {
      OpCode::Close if self.auto_close => {
        match frame.payload.len() {
          0 => {}
          1 => return (Err(WebSocketError::InvalidCloseFrame), None),
          _ => {
            let code = u16::from_be_bytes([frame.payload[0], frame.payload[1]]);

            if simdutf8::basic::from_utf8(&frame.payload[2..]).is_err() {
              return (Err(WebSocketError::InvalidUTF8), None);
            }

            if !close::is_allowed(code) {
              return (
                Err(WebSocketError::InvalidCloseCode),
                Some(Frame::close(1002, &frame.payload[2..])),
              );
            }
          }
        };

        let obligated_send = Frame::close_raw(frame.payload.to_owned().into());
        (Ok(Some(frame)), Some(obligated_send))
      }
      OpCode::Ping if self.auto_pong => {
        (Ok(None), Some(Frame::pong(frame.payload)))
      }
      OpCode::Text => {
        if frame.fin && !frame.is_utf8() {
          (Err(WebSocketError::InvalidUTF8), None)
        } else {
          (Ok(Some(frame)), None)
        }
      }
      _ => (Ok(Some(frame)), None),
    }
  }

  async fn parse_frame_header<'a, S>(
    &mut self,
    stream: &mut S,
  ) -> Result<Frame<'a>, WebSocketError>
  where
    S: AsyncRead + Unpin,
  {
    macro_rules! eof {
      ($n:expr) => {{
        if $n == 0 {
          return Err(WebSocketError::UnexpectedEOF);
        }
      }};
    }

    // Read the first two bytes
    while self.buffer.remaining() < 2 {
      eof!(stream.read_buf(&mut self.buffer).await?);
    }

    let fin = self.buffer[0] & 0b10000000 != 0;
    let rsv1 = self.buffer[0] & 0b01000000 != 0;
    let rsv2 = self.buffer[0] & 0b00100000 != 0;
    let rsv3 = self.buffer[0] & 0b00010000 != 0;

    if rsv1 || rsv2 || rsv3 {
      return Err(WebSocketError::ReservedBitsNotZero);
    }

    let opcode = frame::OpCode::try_from(self.buffer[0] & 0b00001111)?;
    let masked = self.buffer[1] & 0b10000000 != 0;

    // RFC 6455 section 5.1: a client MUST mask all frames it sends and a
    // server MUST NOT mask any.
    match (self.role, masked) {
      (Role::Server, false) => return Err(WebSocketError::UnmaskedClientFrame),
      (Role::Client, true) => return Err(WebSocketError::MaskedServerFrame),
      _ => {}
    }

    let length_code = self.buffer[1] & 0x7F;
    let extra = match length_code {
      126 => 2,
      127 => 8,
      _ => 0,
    };

    self.buffer.advance(2);
    while self.buffer.remaining() < extra + masked as usize * 4 {
      eof!(stream.read_buf(&mut self.buffer).await?);
    }

    let payload_len: usize = match extra {
      0 => usize::from(length_code),
      2 => self.buffer.get_u16() as usize,
      // `usize` is only 4 bytes wide on 32-bit targets: check for overflow.
      8 => match usize::try_from(self.buffer.get_u64()) {
        Ok(length) => length,
        Err(_) => return Err(WebSocketError::FrameTooLarge),
      },
      _ => unreachable!(),
    };

    let mask = if masked {
      Some(self.buffer.get_u32().to_be_bytes())
    } else {
      None
    };

    if frame::is_control(opcode) && !fin {
      return Err(WebSocketError::ControlFrameFragmented);
    }

    if frame::is_control(opcode) && payload_len > 125 {
      return Err(WebSocketError::ControlFrameTooLarge);
    }

    if payload_len >= MAX_MESSAGE_SIZE {
      return Err(WebSocketError::FrameTooLarge);
    }

    // Reserve a bit more to try to get next frame header and avoid a syscall to read it next time
    self.buffer.reserve(payload_len + MAX_HEADER_SIZE);
    while payload_len > self.buffer.remaining() {
      eof!(stream.read_buf(&mut self.buffer).await?);
    }

    // if we read too much it will stay in the buffer, for the next call to this method
    let payload = self.buffer.split_to(payload_len);
    let frame = Frame::new(fin, opcode, mask, Payload::Bytes(payload));
    Ok(frame)
  }
}

impl WriteHalf {
  pub(crate) fn after_handshake(role: Role) -> Self {
    Self {
      role,
      closed: false,
      vectored: true,
      write_buffer: Vec::with_capacity(2),
    }
  }

  /// Writes a frame to the provided stream.
  pub(crate) async fn write_frame<'a, S>(
    &'a mut self,
    stream: &mut S,
    mut frame: Frame<'a>,
  ) -> Result<(), WebSocketError>
  where
    S: AsyncWrite + Unpin,
  {
    match self.role {
      Role::Client => frame.mask(),
      Role::Server => frame.clear_mask(),
    }

    if self.closed {
      if frame.opcode == OpCode::Close {
        return Ok(()); // Already sent close, this is a no-op
      }
      return Err(WebSocketError::ConnectionClosed);
    }
    let is_close = frame.opcode == OpCode::Close;
    if is_close {
      self.closed = true;
    }

    if self.vectored && frame.payload.len() > WRITEV_THRESHOLD {
      frame.writev(stream).await?;
    } else {
      let text = frame.write(&mut self.write_buffer);
      stream.write_all(text).await?;
    }

    Ok(())
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  async fn read(
    role: Role,
    bytes: &[u8],
  ) -> Result<Option<Frame<'static>>, WebSocketError> {
    let mut stream = bytes;
    ReadHalf::after_handshake(role)
      .read_frame_inner(&mut stream)
      .await
      .0
  }

  const MASK: [u8; 4] = [1, 2, 3, 4];

  #[tokio::test]
  async fn server_requires_masked_frames() {
    // Unmasked text "a".
    let res = read(Role::Server, &[0x81, 1, b'a']).await;
    assert!(matches!(res, Err(WebSocketError::UnmaskedClientFrame)));
    // Masked text "a".
    let frame = read(Role::Server, &[0x81, 0x81, 1, 2, 3, 4, b'a' ^ 1])
      .await
      .unwrap()
      .unwrap();
    assert_eq!(&*frame.payload, b"a");
  }

  #[tokio::test]
  async fn client_rejects_masked_frames() {
    let res = read(Role::Client, &[0x81, 0x81, 1, 2, 3, 4, b'a' ^ 1]).await;
    assert!(matches!(res, Err(WebSocketError::MaskedServerFrame)));
    let frame = read(Role::Client, &[0x81, 1, b'a']).await.unwrap().unwrap();
    assert_eq!(&*frame.payload, b"a");
  }

  #[tokio::test]
  async fn control_frames_are_limited_to_125_bytes() {
    for opcode in [0x88u8, 0x89, 0x8a] {
      let mut bytes = vec![opcode, 126, 0, 126];
      bytes.extend_from_slice(&[0; 126]);
      let res = read(Role::Client, &bytes).await;
      assert!(
        matches!(res, Err(WebSocketError::ControlFrameTooLarge)),
        "opcode {opcode:#x}"
      );
    }
    // 125 bytes is fine.
    let mut bytes = vec![0x8a, 125];
    bytes.extend_from_slice(&[0; 125]);
    assert!(read(Role::Client, &bytes).await.is_ok());
  }

  #[tokio::test]
  async fn server_frames_are_never_masked() {
    let mut write_half = WriteHalf::after_handshake(Role::Server);
    let mut out = Vec::new();
    let frame = Frame::new(true, OpCode::Binary, Some(MASK), vec![1].into());
    write_half.write_frame(&mut out, frame).await.unwrap();
    assert_eq!(out, [0x82, 1, 1]);
  }

  const _: () = {
    const fn assert_unsync<S>() {
      // Generic trait with a blanket impl over `()` for all types.
      trait AmbiguousIfImpl<A> {
        // Required for actually being able to reference the trait.
        fn some_item() {}
      }

      impl<T: ?Sized> AmbiguousIfImpl<()> for T {}

      // Used for the specialized impl when *all* traits in
      // `$($t)+` are implemented.
      #[allow(dead_code)]
      struct Invalid;

      impl<T: ?Sized + Sync> AmbiguousIfImpl<Invalid> for T {}

      // If there is only one specialized trait impl, type inference with
      // `_` can be resolved and this can compile. Fails to compile if
      // `$x` implements `AmbiguousIfImpl<Invalid>`.
      let _ = <S as AmbiguousIfImpl<_>>::some_item;
    }
    assert_unsync::<WebSocket<tokio::net::TcpStream>>();
  };
}
