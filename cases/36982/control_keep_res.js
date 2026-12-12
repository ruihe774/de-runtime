// Positive control for #36982: keep a strong reference to the Response
// alongside the reader. The dependent abort signal is then reachable, so the
// abort must cancel the body and the pending read must reject with AbortError.
const enc = new TextEncoder();
const held = [];

const server = Deno.serve(
  { port: 0, hostname: "127.0.0.1", onListen() {} },
  () =>
    new Response(
      new ReadableStream({
        start(c) {
          c.enqueue(enc.encode("first chunk"));
        },
      }),
    ),
);

async function openBody(signal) {
  const res = await fetch(`http://127.0.0.1:${server.addr.port}/`, { signal });
  held.push(res); // keep the Response alive
  return res.body.getReader();
}

const controller = new AbortController();
const reader = await openBody(controller.signal);
await reader.read();
globalThis.gc();
controller.abort();
const outcome = await Promise.race([
  reader.read().then(() => "resolved", (e) => `rejected: ${e.name}`),
  new Promise((r) => setTimeout(() => r("still pending after 2s"), 2000)),
]);
console.log(`keep Response alive, gc before abort -> ${outcome}`);
console.log("held Responses:", held.length);
reader.cancel().catch(() => {});
await server.shutdown();
