// Adapted from denoland/deno#36982 (original repro, local loopback only).
// Aborting a fetch must cancel the response body even after the Response
// object has been garbage-collected; only the body reader is kept.
const enc = new TextEncoder();

const server = Deno.serve({ port: 0, hostname: "127.0.0.1", onListen() {} }, () =>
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
  return res.body.getReader(); // keep only the reader
}

for (const collect of [false, true]) {
  const controller = new AbortController();
  const reader = await openBody(controller.signal);
  await reader.read(); // first chunk arrives
  if (collect) globalThis.gc();
  controller.abort();
  const outcome = await Promise.race([
    reader.read().then(() => "resolved", (e) => `rejected: ${e.name}`),
    new Promise((r) => setTimeout(() => r("still pending after 2s"), 2000)),
  ]);
  console.log(`gc before abort: ${collect} -> ${outcome}`);
  reader.cancel().catch(() => {});
}

await server.shutdown();
console.log("server shutdown");
