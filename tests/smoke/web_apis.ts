/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
import { assert, assertEquals } from "./assert.ts";

// URL / encoding / cloning
const url = new URL("https://a.example/b?c=1&c=2#h");
assertEquals(url.searchParams.getAll("c"), ["1", "2"]);
assertEquals(new TextDecoder().decode(new TextEncoder().encode("é✓")), "é✓");
assertEquals(
  structuredClone({ a: [1, new Date(0)], m: new Map([[1, 2]]) }).m.get(1),
  2,
);
assertEquals(atob(btoa("hello")), "hello");
// Platform objects that are not serializable throw at any depth (MessageChannel
// and stream readers are not EventTargets, so they carry their own marker); a
// MessagePort still transfers.
const cloneError = (value: unknown) => {
  try {
    structuredClone(value);
    return "cloned";
  } catch (e) {
    return (e as DOMException).name;
  }
};
for (const value of [
  new MessageChannel(),
  new AbortController(),
  new ReadableStream().getReader(),
  navigator,
  new Event("x"),
]) {
  assertEquals(cloneError(value), "DataCloneError");
  assertEquals(cloneError({ nested: [value] }), "DataCloneError");
}
{
  const { port1, port2 } = new MessageChannel();
  const cloned = structuredClone({ port1 }, { transfer: [port1] });
  assert(cloned.port1 instanceof MessagePort);
  cloned.port1.close();
  port2.close();
}
assert(new URLPattern({ pathname: "/x/:id" }).test("https://h/x/1"));
// The runner supplies an expected locale when it controls ICU's environment.
if (Deno.args.length > 0) {
  assertEquals(navigator.language, Deno.args[0]);
}
assertEquals(navigator.languages[0], navigator.language);
// Web Workers get the same locale as the main worker
const localeWorker = new Worker(
  "data:text/javascript,postMessage([navigator.language,...navigator.languages].join('|'))",
  { type: "module" },
);
const workerLocale = new Promise<string>(
  (r) => (localeWorker.onmessage = (e) => r(e.data)),
);
assertEquals(
  await workerLocale,
  [navigator.language, ...navigator.languages].join("|"),
);
localeWorker.terminate();

// crypto
const digest = new Uint8Array(
  await crypto.subtle.digest("SHA-256", new TextEncoder().encode("abc")),
);
assertEquals(digest[0], 0xba);
assertEquals(crypto.randomUUID().length, 36);
const key = await crypto.subtle.generateKey(
  { name: "HMAC", hash: "SHA-256" },
  true,
  ["sign"],
);
assert(
  (await crypto.subtle.sign("HMAC", key, new Uint8Array(4))).byteLength === 32,
);

// timers, events, abort
const order: string[] = [];
setTimeout(() => order.push("timeout"), 5);
queueMicrotask(() => order.push("microtask"));
await new Promise((r) => setTimeout(r, 20));
assertEquals(order, ["microtask", "timeout"]);
const et = new EventTarget();
let fired = 0;
et.addEventListener("x", () => fired++, { once: true });
et.dispatchEvent(new Event("x"));
et.dispatchEvent(new Event("x"));
assertEquals(fired, 1);
const timeoutSignal = AbortSignal.timeout(5);
await new Promise((r) => timeoutSignal.addEventListener("abort", r));
assertEquals(timeoutSignal.reason.name, "TimeoutError");

// streams, blob, compression, message channel
const chunks: number[] = [];
for await (const c of new ReadableStream({
  start(c) {
    c.enqueue(1);
    c.enqueue(2);
    c.close();
  },
}))
  chunks.push(c);
assertEquals(chunks, [1, 2]);
assertEquals(await new Blob(["a", "b"]).text(), "ab");
const gz = new Blob(["compress me"])
  .stream()
  .pipeThrough(new CompressionStream("gzip"));
assertEquals(
  await new Response(gz.pipeThrough(new DecompressionStream("gzip"))).text(),
  "compress me",
);
// invalid input is a TypeError (the message is flate2's and not specified)
let gzErr: unknown;
try {
  await new DecompressionStream("gzip").writable.close();
} catch (e) {
  gzErr = e;
}
assert(gzErr instanceof TypeError);
const { port1, port2 } = new MessageChannel();
const got = new Promise((r) => (port2.onmessage = (e) => r(e.data)));
port1.postMessage("mc");
assertEquals(await got, "mc");
port1.close();
assert(performance.now() > 0);

// fetch + Deno.serve + WebSocket
const ac = new AbortController();
const server = Deno.serve(
  { port: 0, signal: ac.signal, onListen() {} },
  (req) => {
    if (req.headers.get("upgrade") === "websocket") {
      const { socket, response } = Deno.upgradeWebSocket(req);
      socket.onmessage = (e) => socket.send(`echo:${e.data}`);
      return response;
    }
    return new Response(JSON.stringify({ path: new URL(req.url).pathname }), {
      headers: { "content-type": "application/json" },
    });
  },
);
const base = `127.0.0.1:${server.addr.port}`;
assertEquals(await (await fetch(`http://${base}/p`)).json(), { path: "/p" });
const ws = new WebSocket(`ws://${base}/`);
await new Promise((r) => (ws.onopen = r));
const reply = new Promise((r) => (ws.onmessage = (e) => r(e.data)));
ws.send("hi");
assertEquals(await reply, "echo:hi");
ws.close();
await new Promise((r) => (ws.onclose = r));

// Web Worker (TypeScript worker module)
const worker = new Worker(new URL("./modules/worker.ts", import.meta.url), {
  type: "module",
});
const workerReply = new Promise((r) => (worker.onmessage = (e) => r(e.data)));
worker.postMessage(20);
assertEquals(await workerReply, 40);
worker.terminate();

await server.shutdown();
console.log("ok");
