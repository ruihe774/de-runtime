// deno-lint-ignore-file no-console
// The APIs that are evaluated in the startup snapshot are installed as plain
// data properties (not lazy accessors), and the internals that the serve and
// request scripts register exist without first using those APIs.
import { assert, assertEquals } from "./assert.ts";

// Classes: writable, non-enumerable, configurable data properties.
for (
  const name of [
    "Request",
    "Response",
    "Headers",
    "FormData",
    "ReadableStream",
    "WritableStream",
    "TransformStream",
    "CompressionStream",
    "TextEncoder",
    "TextDecoder",
    "URLPattern",
    "FileReader",
    "BroadcastChannel",
    "WebSocket",
    "ImageData",
    "DOMMatrix",
    "DOMRect",
    "LockManager",
  ]
) {
  const d = Object.getOwnPropertyDescriptor(globalThis, name);
  assert(d !== undefined, `${name} is missing`);
  assert("value" in d, `${name} should be a data property`);
  assertEquals(
    [typeof d.value, d.writable, d.enumerable, d.configurable],
    ["function", true, false, true],
    name,
  );
}

// Functions.
for (
  const name of [
    "fetch",
    "atob",
    "btoa",
    "alert",
    "confirm",
    "prompt",
    "EventSource",
  ]
) {
  const d = Object.getOwnPropertyDescriptor(globalThis, name);
  assert(d !== undefined && "value" in d, `${name} should be a data property`);
  assertEquals([typeof d.value, d.writable, d.configurable], [
    "function",
    true,
    true,
  ], name);
}
assertEquals([fetch.name, fetch.length], ["fetch", 1]);

// Deno namespace.
for (
  const name of ["serve", "serveHttp", "upgradeWebSocket", "Command", "spawn"]
) {
  const d = Object.getOwnPropertyDescriptor(Deno, name);
  assert(
    d !== undefined && "value" in d,
    `Deno.${name} should be a data property`,
  );
  assertEquals(typeof d.value, "function", name);
}

// An assignment replaces the value in place and keeps the attributes.
const originalResponse = globalThis.Response;
globalThis.Response = 1;
assertEquals(globalThis.Response, 1);
assertEquals(
  Object.getOwnPropertyDescriptor(globalThis, "Response").enumerable,
  false,
);
globalThis.Response = originalResponse;

// Internals registered by the serve, websocket and request scripts.
const internals = Deno[Deno.internal];
for (
  const name of [
    "addTrailers",
    "serveHttpOnListener",
    "serveHttpOnConnection",
    "buildCaseInsensitiveCommaValueFinder",
    "getCachedAbortSignal",
  ]
) {
  const d = Object.getOwnPropertyDescriptor(internals, name);
  assert(
    d !== undefined && "value" in d,
    `internals.${name} should be a data property`,
  );
  assertEquals(typeof d.value, "function", name);
}

console.log("ok");
