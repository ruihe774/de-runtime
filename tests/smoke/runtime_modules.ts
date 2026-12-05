/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// Behaviour that depends on how the runtime's own modules import each other
// (ext/web, ext/fetch): the structured-clone opt-outs, the MessagePort
// registration hook of MessageEvent, inspecting a URL, Blob streams, the
// WebCrypto key symbol and fetch aborts.
import { assert, assertEquals, assertRejects } from "./assert.ts";

// Web API types are not serializable; the marker is installed by
// 00_not_serializable.ts (streams from 13_message_port.ts).
for (const value of [
  new ReadableStream(),
  new WritableStream(),
  new TransformStream(),
  new URL("http://a/"),
  new URLSearchParams("a=1"),
  new Headers(),
  new Request("http://a/"),
  new Response(),
]) {
  const name = value.constructor.name;
  let error: Error | undefined;
  try {
    structuredClone(value);
  } catch (e) {
    error = e as Error;
  }
  assertEquals(error?.name, "DataCloneError", name);
}
assertEquals(structuredClone({ a: [1, 2] }), { a: [1, 2] });

// MessageEvent validates `ports` against MessagePort.prototype, which
// 13_message_port.ts registers with 02_event.ts.
const { port1, port2 } = new MessageChannel();
assertEquals(new MessageEvent("message", { ports: [port1] }).ports.length, 1);
let portError: Error | undefined;
try {
  new MessageEvent("message", { ports: [{}] as unknown as MessagePort[] });
} catch (e) {
  portError = e as Error;
}
assertEquals(portError?.name, "TypeError", "ports of a MessageEvent");
port1.close();
port2.close();

// The console recognizes a URL (01_console.ts reads URLPrototype).
assert(
  Deno.inspect(new URL("http://a/b?c#d")).startsWith("URL {"),
  "inspect URL",
);

// Blob.stream() (09_file.ts imports 06_streams.ts).
const blob = new Blob(["hello"]);
assertEquals(await new Response(blob.stream()).text(), "hello");
assertEquals(await blob.text(), "hello");

// A CryptoKey is cloneable: 00_crypto.ts mints the symbol it hands to Rust.
const key = await crypto.subtle.generateKey(
  { name: "AES-GCM", length: 128 },
  true,
  ["encrypt"],
);
assertEquals(structuredClone(key).type, "secret");

// Aborting a fetch while its request body is being pulled rejects the inner
// promise before the request settles: only the promise handed to the caller may
// report it (no unhandled rejection).
let unhandled = 0;
addEventListener("unhandledrejection", (event) => {
  unhandled++;
  event.preventDefault();
});
const server = Deno.listen({ port: 0 });
const accepted = server.accept().then((conn) => conn);
const controller = new AbortController();
const body = new ReadableStream({
  pull(stream) {
    controller.abort();
    stream.enqueue(new Uint8Array([1]));
  },
});
const pending = fetch(`http://127.0.0.1:${server.addr.port}/`, {
  method: "POST",
  body,
  signal: controller.signal,
});
await assertRejects(() => pending, "AbortError");
await new Promise((resolve) => setTimeout(resolve, 50));
assertEquals(unhandled, 0, "unhandled rejections");
(await accepted).close();
server.close();

console.log("ok");
