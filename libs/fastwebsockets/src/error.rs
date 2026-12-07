use thiserror::Error;

#[derive(Error, Debug)]
pub enum WebSocketError {
  #[error("Invalid fragment")]
  InvalidFragment,
  #[error("Invalid UTF-8")]
  InvalidUTF8,
  #[error("Invalid continuation frame")]
  InvalidContinuationFrame,
  #[error("Invalid status code: {0}")]
  InvalidStatusCode(u16),
  #[error("Invalid upgrade header")]
  InvalidUpgradeHeader,
  #[error("Invalid connection header")]
  InvalidConnectionHeader,
  #[error("Connection is closed")]
  ConnectionClosed,
  #[error("Invalid close frame")]
  InvalidCloseFrame,
  #[error("Invalid close code")]
  InvalidCloseCode,
  #[error("Unexpected EOF")]
  UnexpectedEOF,
  #[error("Reserved bits are not zero")]
  ReservedBitsNotZero,
  #[error("Control frame must not be fragmented")]
  ControlFrameFragmented,
  #[error("Control frame payload must be at most 125 bytes")]
  ControlFrameTooLarge,
  #[error("Frame too large")]
  FrameTooLarge,
  #[error("Message too large")]
  MessageTooLarge,
  #[error("Sec-Websocket-Version must be 13")]
  InvalidSecWebsocketVersion,
  #[error("Invalid value")]
  InvalidValue,
  #[error("Sec-WebSocket-Key header is missing")]
  MissingSecWebSocketKey,
  #[error("Sec-WebSocket-Key must be a base64-encoded 16-byte value")]
  InvalidSecWebSocketKey,
  #[error("Sec-WebSocket-Accept is missing or does not match the key")]
  InvalidSecWebSocketAccept,
  #[error("WebSocket upgrade request must use the GET method")]
  InvalidMethod,
  #[error("WebSocket upgrade request must use HTTP/1.1 or later")]
  InvalidHttpVersion,
  #[error("Client frames must be masked")]
  UnmaskedClientFrame,
  #[error("Server frames must not be masked")]
  MaskedServerFrame,
  #[error(transparent)]
  IoError(#[from] std::io::Error),
  #[error(transparent)]
  HTTPError(#[from] hyper::Error),
  #[error("Failed to send frame")]
  SendError(#[from] Box<dyn std::error::Error + Send + Sync + 'static>),
}
