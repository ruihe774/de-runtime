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

use std::future::Future;

use tokio::io::AsyncRead;
use tokio::io::AsyncWrite;

use crate::MAX_MESSAGE_SIZE;
use crate::OpCode;
use crate::ReadHalf;
use crate::WebSocket;
use crate::WebSocketRead;
use crate::WriteHalf;
use crate::error::WebSocketError;
use crate::frame::Frame;

/// Collects fragmented messages over a WebSocket connection and returns the
/// completed message once all fragments have been received.
///
/// The payload is buffered in memory until the final fragment is received, so
/// use this when streaming messages is not an option.
pub struct FragmentCollector<S> {
  stream: S,
  read_half: ReadHalf,
  write_half: WriteHalf,
  fragments: Fragments,
}

impl<'f, S> FragmentCollector<S> {
  /// Creates a new `FragmentCollector` with the provided `WebSocket`.
  pub fn new(ws: WebSocket<S>) -> FragmentCollector<S>
  where
    S: AsyncRead + AsyncWrite + Unpin,
  {
    let (stream, read_half, write_half) = ws.into_parts_internal();
    FragmentCollector {
      stream,
      read_half,
      write_half,
      fragments: Fragments::default(),
    }
  }

  /// Reads a WebSocket frame, collecting fragmented messages until the final
  /// frame is received and returns the completed message.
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
      if let Some(obligated_send) = obligated_send
        && !is_closed
      {
        self.write_frame(obligated_send).await?;
      }
      let Some(frame) = res? else {
        continue;
      };
      if is_closed && frame.opcode != OpCode::Close {
        return Err(WebSocketError::ConnectionClosed);
      }
      if let Some(frame) = self.fragments.accumulate(frame)? {
        return Ok(frame);
      }
    }
  }

  /// See `WebSocket::write_frame`.
  pub async fn write_frame(
    &mut self,
    frame: Frame<'f>,
  ) -> Result<(), WebSocketError>
  where
    S: AsyncRead + AsyncWrite + Unpin,
  {
    self.write_half.write_frame(&mut self.stream, frame).await
  }
}

/// The read half of a split WebSocket, with fragment collection.
pub struct FragmentCollectorRead<S> {
  stream: S,
  read_half: ReadHalf,
  fragments: Fragments,
}

impl<'f, S> FragmentCollectorRead<S> {
  /// Creates a new `FragmentCollectorRead` with the provided
  /// `WebSocketRead`.
  pub fn new(ws: WebSocketRead<S>) -> FragmentCollectorRead<S>
  where
    S: AsyncRead + Unpin,
  {
    let (stream, read_half) = ws.into_parts_internal();
    FragmentCollectorRead {
      stream,
      read_half,
      fragments: Fragments::default(),
    }
  }

  /// Reads a WebSocket frame, collecting fragmented messages until the final
  /// frame is received and returns the completed message.
  ///
  /// Frames that must be sent in response (close, pong) are passed to
  /// `send_fn`. Text frames payload is guaranteed to be valid UTF-8.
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
      let Some(frame) = res? else {
        continue;
      };
      if let Some(frame) = self.fragments.accumulate(frame)? {
        return Ok(frame);
      }
    }
  }
}

/// A partially received data message.
struct Message {
  opcode: OpCode,
  data: Vec<u8>,
  /// For text messages, the length of the prefix of `data` known to be valid
  /// UTF-8. The rest is an incomplete character at the end of a fragment.
  validated: usize,
}

impl Message {
  fn new(opcode: OpCode, data: Vec<u8>) -> Result<Self, WebSocketError> {
    let mut message = Self {
      opcode,
      data,
      validated: 0,
    };
    message.validate()?;
    Ok(message)
  }

  /// Validates the bytes appended since the last call. A character that is
  /// only cut off by the end of the data is carried over to the next
  /// fragment; any other invalid sequence fails right away.
  fn validate(&mut self) -> Result<(), WebSocketError> {
    if self.opcode != OpCode::Text {
      return Ok(());
    }
    match simdutf8::compat::from_utf8(&self.data[self.validated..]) {
      Ok(_) => self.validated = self.data.len(),
      Err(e) if e.error_len().is_none() => self.validated += e.valid_up_to(),
      Err(_) => return Err(WebSocketError::InvalidUTF8),
    }
    Ok(())
  }
}

/// Accumulates potentially fragmented [`Frame`]s to defragment the incoming
/// WebSocket stream.
#[derive(Default)]
struct Fragments {
  message: Option<Message>,
}

impl Fragments {
  fn accumulate<'f>(
    &mut self,
    frame: Frame<'f>,
  ) -> Result<Option<Frame<'f>>, WebSocketError> {
    match frame.opcode {
      OpCode::Text | OpCode::Binary => {
        if frame.fin {
          if self.message.is_some() {
            return Err(WebSocketError::InvalidFragment);
          }
          // An unfragmented text frame was validated when it was read.
          return Ok(Some(Frame::new(true, frame.opcode, None, frame.payload)));
        }
        // RFC 6455 section 5.4: the fragments of one message must not be
        // interleaved with another data message.
        if self.message.is_some() {
          return Err(WebSocketError::InvalidFragment);
        }
        self.message = Some(Message::new(frame.opcode, frame.payload.into())?);
      }
      OpCode::Continuation => {
        let message = self
          .message
          .as_mut()
          .ok_or(WebSocketError::InvalidContinuationFrame)?;
        // Each frame is bounded on its own; bound the whole message too.
        if message.data.len().saturating_add(frame.payload.len())
          >= MAX_MESSAGE_SIZE
        {
          return Err(WebSocketError::MessageTooLarge);
        }
        message.data.extend_from_slice(&frame.payload);
        message.validate()?;
        if frame.fin {
          let message = self.message.take().unwrap();
          if message.validated != message.data.len()
            && message.opcode == OpCode::Text
          {
            return Err(WebSocketError::InvalidUTF8);
          }
          return Ok(Some(Frame::new(
            true,
            message.opcode,
            None,
            message.data.into(),
          )));
        }
      }
      _ => return Ok(Some(frame)),
    }

    Ok(None)
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  fn frame(fin: bool, opcode: OpCode, payload: &[u8]) -> Frame<'static> {
    Frame::new(fin, opcode, None, payload.to_vec().into())
  }

  fn collect(
    frames: &[(bool, OpCode, &[u8])],
  ) -> Result<Option<Vec<u8>>, WebSocketError> {
    let mut fragments = Fragments::default();
    let mut out = None;
    for &(fin, opcode, payload) in frames {
      out = fragments
        .accumulate(frame(fin, opcode, payload))?
        .map(|f| f.payload.into());
    }
    Ok(out)
  }

  const T: OpCode = OpCode::Text;
  const C: OpCode = OpCode::Continuation;

  #[test]
  fn binary_fragments() {
    let out = collect(&[
      (false, OpCode::Binary, b"\xff\x00"),
      (false, C, b"\xfe"),
      (true, C, b"\x01"),
    ]);
    assert_eq!(out.unwrap().unwrap(), b"\xff\x00\xfe\x01");
  }

  #[test]
  fn char_split_in_two() {
    let s = "a€b".as_bytes(); // € is 3 bytes
    let out = collect(&[(false, T, &s[..2]), (true, C, &s[2..])]);
    assert_eq!(out.unwrap().unwrap(), s);
  }

  #[test]
  fn char_split_in_three() {
    let s = "€".as_bytes();
    let out = collect(&[
      (false, T, &s[..1]),
      (false, C, &s[1..2]),
      (true, C, &s[2..]),
    ]);
    assert_eq!(out.unwrap().unwrap(), s);
  }

  #[test]
  fn invalid_byte_fails_before_fin() {
    let out = collect(&[(false, T, b"ok"), (false, C, b"\xff")]);
    assert!(matches!(out, Err(WebSocketError::InvalidUTF8)));
  }

  #[test]
  fn invalid_first_fragment() {
    let out = collect(&[(false, T, b"\xc0\x80")]);
    assert!(matches!(out, Err(WebSocketError::InvalidUTF8)));
  }

  #[test]
  fn truncated_char_at_fin() {
    let s = "€".as_bytes();
    let out = collect(&[(false, T, b"a"), (true, C, &s[..2])]);
    assert!(matches!(out, Err(WebSocketError::InvalidUTF8)));
  }

  #[test]
  fn continuation_without_start() {
    let out = collect(&[(true, C, b"a")]);
    assert!(matches!(out, Err(WebSocketError::InvalidContinuationFrame)));
  }

  #[test]
  fn data_frame_inside_message() {
    let out = collect(&[(false, T, b"a"), (true, OpCode::Binary, b"b")]);
    assert!(matches!(out, Err(WebSocketError::InvalidFragment)));
  }

  #[test]
  fn new_message_inside_message() {
    let out = collect(&[(false, T, b"a"), (false, OpCode::Binary, b"b")]);
    assert!(matches!(out, Err(WebSocketError::InvalidFragment)));
    let out = collect(&[(false, T, b"a"), (false, T, b"b")]);
    assert!(matches!(out, Err(WebSocketError::InvalidFragment)));
  }

  #[test]
  fn message_size_is_capped() {
    for opcode in [T, OpCode::Binary] {
      let half = vec![b'a'; MAX_MESSAGE_SIZE / 2];
      let mut fragments = Fragments::default();
      assert!(
        fragments
          .accumulate(frame(false, opcode, &half))
          .unwrap()
          .is_none()
      );
      // One byte short of the limit is fine ...
      assert!(
        fragments
          .accumulate(frame(false, C, &half[..half.len() - 1]))
          .unwrap()
          .is_none()
      );
      // ... and reaching it is not.
      let res = fragments.accumulate(frame(true, C, b"aa"));
      assert!(matches!(res, Err(WebSocketError::MessageTooLarge)));
    }
  }

  #[test]
  fn control_frames_pass_through() {
    let mut fragments = Fragments::default();
    fragments.accumulate(frame(false, T, b"a")).unwrap();
    let ping = fragments
      .accumulate(frame(true, OpCode::Ping, b"p"))
      .unwrap()
      .unwrap();
    assert_eq!(ping.opcode, OpCode::Ping);
    let done = fragments.accumulate(frame(true, C, b"b")).unwrap().unwrap();
    assert_eq!(&*done.payload, b"ab");
  }
}
