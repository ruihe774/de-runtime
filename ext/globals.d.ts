// Copyright 2018-2026 the Deno authors. MIT license.

// deno-lint-ignore-file no-explicit-any

// Ambient declarations for the extensions. The `lib` of tsconfig.json has no DOM,
// so the web globals they use by name are declared here.
declare var DOMException: any;
declare var Response: any;
declare var Request: any;
declare var MessageEvent: any;

// Descriptors are written `{ __proto__: null, value, ... }` so that they do not
// inherit from Object.prototype; TypeScript counts `__proto__` as an excess property.
interface PropertyDescriptor {
  __proto__?: null;
}
