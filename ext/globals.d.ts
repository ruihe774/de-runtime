// Copyright 2018-2026 the Deno authors. MIT license.

// deno-lint-ignore-file no-explicit-any

// Ambient declarations for the extensions. The `lib` of tsconfig.json has no DOM,
// so the web globals they use by name are declared here.
declare var DOMException: typeof import("ext:deno_web/01_dom_exception.js").DOMException;
declare var Response: typeof import("ext:deno_fetch/23_response.js").Response;
declare var Request: typeof import("ext:deno_fetch/23_request.js").Request;
declare var MessageEvent: typeof import("ext:deno_web/02_event.js").MessageEvent;
declare var URL: typeof import("ext:deno_web/00_url.js").URL;
declare var URLSearchParams: typeof import("ext:deno_web/00_url.js").URLSearchParams;
declare var ReadableStream: typeof import("ext:deno_web/06_streams.js").ReadableStream;
declare var WritableStream: typeof import("ext:deno_web/06_streams.js").WritableStream;
declare var TransformStream: typeof import("ext:deno_web/06_streams.js").TransformStream;
declare var TextEncoder: typeof import("ext:deno_web/08_text_encoding.js").TextEncoder;
declare var TextEncoderStream: typeof import("ext:deno_web/08_text_encoding.js").TextEncoderStream;
declare var Event: typeof import("ext:deno_web/02_event.js").Event;
declare var ErrorEvent: typeof import("ext:deno_web/02_event.js").ErrorEvent;
declare var Blob: typeof import("ext:deno_web/09_file.js").Blob;
declare var Headers: typeof import("ext:deno_fetch/20_headers.js").Headers;
declare var AbortController: typeof import("ext:deno_web/03_abort_signal.js").AbortController;
declare var AbortSignal: typeof import("ext:deno_web/03_abort_signal.js").AbortSignal;
declare var MessageChannel: typeof import("ext:deno_web/13_message_port.js").MessageChannel;
declare var Window: typeof import("ext:deno_web/04_global_interfaces.js").Window;
declare var DedicatedWorkerGlobalScope: typeof import("ext:deno_web/04_global_interfaces.js").DedicatedWorkerGlobalScope;
declare var Deno: typeof import("ext:runtime/90_deno_ns.js").denoNs;
declare var console: InstanceType<
  typeof import("ext:deno_web/01_console.js").Console
>;
declare var setTimeout: typeof import("ext:deno_web/02_timers.js").setTimeout;
declare var clearTimeout: typeof import("ext:deno_web/02_timers.js").clearTimeout;

// Descriptors are written `{ __proto__: null, value, ... }` so that they do not
// inherit from Object.prototype; TypeScript counts `__proto__` as an excess property.
interface PropertyDescriptor {
  __proto__?: null;
}

// Registered by the build (runtime/snapshot.rs), not a source file.
declare module "ext:deno_features/flags.js" {
  export const unstableIds: {
    readonly net: number;
    readonly rawImports: number;
    readonly unsafeProto: number;
    readonly workerOptions: number;
  };
}
