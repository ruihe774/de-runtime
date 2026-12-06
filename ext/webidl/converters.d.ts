// Copyright 2018-2026 the Deno authors. MIT license.

// The WebIDL converters that the extensions register on `webidl.converters`
// (ext/webidl/00_webidl.ts: `Converters`). Naming a converter here makes a typo at its
// registration or use a type error. Each one is still `Converter<any>`: give it the
// type of the converted value when the file that registers it is typed.

type UntypedConverter = import("ext:deno_webidl/00_webidl.js").Converter<any>;

interface RegisteredConverters {
  ResponseInit_fast: UntypedConverter;
  "sequence<sequence<USVString>> or record<USVString, USVString> or USVString": UntypedConverter;
  AbortSignal: UntypedConverter;
  Blob: UntypedConverter;
  BlobPart: UntypedConverter;
  BlobPropertyBag: UntypedConverter;
  BodyInit_DOMString: UntypedConverter;
  "BodyInit_DOMString?": UntypedConverter;
  CompressionFormat: UntypedConverter;
  "DOMString or DOMHighResTimeStamp": UntypedConverter;
  "DOMString or PerformanceMeasureOptions": UntypedConverter;
  EndingType: UntypedConverter;
  EventSourceInit: UntypedConverter;
  FilePropertyBag: UntypedConverter;
  FormData: UntypedConverter;
  Headers: UntypedConverter;
  HeadersInit: UntypedConverter;
  LockMode: UntypedConverter;
  LockOptions: UntypedConverter;
  Performance: UntypedConverter;
  PerformanceMarkOptions: UntypedConverter;
  PerformanceMeasureOptions: UntypedConverter;
  QueuingStrategy: UntypedConverter;
  QueuingStrategyInit: UntypedConverter;
  ReadableStream: UntypedConverter;
  ReadableStreamBYOBReaderReadOptions: UntypedConverter;
  ReadableStreamGetReaderOptions: UntypedConverter;
  ReadableStreamIteratorOptions: UntypedConverter;
  ReadableStreamReaderMode: UntypedConverter;
  ReadableStreamType: UntypedConverter;
  ReadableWritablePair: UntypedConverter;
  ReferrerPolicy: UntypedConverter;
  Request: UntypedConverter;
  RequestCache: UntypedConverter;
  RequestCredentials: UntypedConverter;
  RequestInfo_DOMString: import("ext:deno_webidl/00_webidl.js").Converter<
    import("ext:deno_fetch/23_request.js").Request | string
  >;
  RequestInit: import("ext:deno_webidl/00_webidl.js").Converter<
    import("ext:deno_fetch/23_request.js").ConvertedRequestInit
  >;
  RequestMode: UntypedConverter;
  RequestPriority: UntypedConverter;
  RequestRedirect: UntypedConverter;
  Response: UntypedConverter;
  ResponseInit: UntypedConverter;
  StreamPipeOptions: UntypedConverter;
  StructuredSerializeOptions: UntypedConverter;
  TextDecodeOptions: UntypedConverter;
  TextDecoderOptions: UntypedConverter;
  Transformer: UntypedConverter;
  URLPatternInit: UntypedConverter;
  URLPatternInput: UntypedConverter;
  URLPatternOptions: UntypedConverter;
  URLSearchParams: UntypedConverter;
  UnderlyingSink: UntypedConverter;
  UnderlyingSource: UntypedConverter;
  WebSocketCloseInfo: UntypedConverter;
  WebSocketInit: UntypedConverter;
  "WebSocketInit or sequence<DOMString> or DOMString": UntypedConverter;
  WebSocketSend: UntypedConverter;
  WebSocketStreamOptions: UntypedConverter;
  WebTransportCloseInfo: import("ext:deno_webidl/00_webidl.js").Converter<
    import("ext:deno_web/webtransport.js").ConvertedWebTransportCloseInfo
  >;
  WebTransportCongestionControl: import("ext:deno_webidl/00_webidl.js").Converter<
    import("ext:deno_web/webtransport.js").WebTransportCongestionControl
  >;
  WebTransportErrorOptions: import("ext:deno_webidl/00_webidl.js").Converter<
    import("ext:deno_web/webtransport.js").ConvertedWebTransportErrorOptions
  >;
  WebTransportErrorSource: import("ext:deno_webidl/00_webidl.js").Converter<
    import("ext:deno_web/webtransport.js").ConvertedWebTransportErrorOptions["source"]
  >;
  WebTransportHash: import("ext:deno_webidl/00_webidl.js").Converter<
    import("ext:deno_web/webtransport.js").WebTransportHash
  >;
  WebTransportOptions: import("ext:deno_webidl/00_webidl.js").Converter<
    import("ext:deno_web/webtransport.js").ConvertedWebTransportOptions
  >;
  WebTransportSendGroup: import("ext:deno_webidl/00_webidl.js").Converter<
    import("ext:deno_web/webtransport.js").WebTransportSendGroup
  >;
  WebTransportSendStreamOptions: import("ext:deno_webidl/00_webidl.js").Converter<
    import("ext:deno_web/webtransport.js").ConvertedWebTransportSendStreamOptions
  >;
  WorkerType: UntypedConverter;
  WritableStream: UntypedConverter;
  "async_sequence<Uint8Array>": UntypedConverter;
  "async_sequence<any>": UntypedConverter;
  "sequence<AbortSignal>": UntypedConverter;
  "sequence<BlobPart>": UntypedConverter;
  "sequence<WebTransportHash>": import("ext:deno_webidl/00_webidl.js").Converter<
    import("ext:deno_web/webtransport.js").WebTransportHash[]
  >;
}
