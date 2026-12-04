// Issue 26924 (Windows-only report): a Deno.serve handler's req.signal "abort"
// listener is claimed not to fire (or to fire late) when the client cancels.
// Adapted from the Hono repro without Hono and without node:net (removed in
// this fork): a raw TCP client connects, sends a request, then closes the
// connection while the handler is still awaiting. On Linux the report says the
// abort listener should fire promptly.
const holdMs = 5000;
const t0 = performance.now();
let abortAt = null;
let handlerDoneAt = null;

const server = Deno.serve({
  port: 0,
  hostname: "127.0.0.1",
  onListen({ port }) {
    console.log("LISTEN_PORT", port);
  },
}, async (req) => {
  req.signal.addEventListener("abort", () => {
    abortAt = performance.now() - t0;
    console.log("ABORT_EVENT at", Math.round(abortAt), "ms");
  });
  console.log("handler start, signal.aborted=", req.signal.aborted);
  await new Promise((r) => setTimeout(r, holdMs));
  handlerDoneAt = performance.now() - t0;
  console.log(
    "handler done at", Math.round(handlerDoneAt), "ms, abortAt=",
    abortAt === null ? "null" : Math.round(abortAt),
  );
  return new Response("done");
});

const conn = await Deno.connect({
  hostname: "127.0.0.1",
  port: server.addr.port,
});
await conn.write(
  new TextEncoder().encode("GET / HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n"),
);
await new Promise((r) => setTimeout(r, 500));
console.log("client: closing connection at", Math.round(performance.now() - t0), "ms");
conn.close();

await new Promise((r) => setTimeout(r, holdMs + 500));
console.log("RESULT abortFired=", abortAt !== null, "abortAt=", abortAt === null ? null : Math.round(abortAt));
await server.shutdown();
Deno.exit(0);
