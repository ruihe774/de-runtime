// Copyright 2018-2026 the Deno authors. MIT license.

// deno-lint-ignore-file no-explicit-any

// Ambient declarations for the extensions. The `lib` of tsconfig.json has no DOM,
// so the web globals they use by name are declared here.
declare var DOMException: any;
declare var Response: any;
declare var Request: any;
declare var MessageEvent: any;
declare var URL: any;
declare var URLSearchParams: any;
declare var ReadableStream: any;
declare var WritableStream: any;
declare var TransformStream: any;
declare var TextEncoder: any;
declare var TextEncoderStream: any;
declare var Event: any;
declare var ErrorEvent: any;
declare var Blob: any;
declare var Headers: any;
declare var AbortController: any;
declare var AbortSignal: any;
declare var MessageChannel: any;
declare var Window: any;
declare var DedicatedWorkerGlobalScope: any;
declare var Deno: any;
declare var console: any;
declare function setTimeout(...args: any[]): any;
declare function clearTimeout(...args: any[]): void;

// Descriptors are written `{ __proto__: null, value, ... }` so that they do not
// inherit from Object.prototype; TypeScript counts `__proto__` as an excess property.
interface PropertyDescriptor {
  __proto__?: null;
}

// Registered by the build (runtime/snapshot.rs), not a source file.
declare module "ext:deno_features/flags.js" {
  export const unstableIds: any;
}
