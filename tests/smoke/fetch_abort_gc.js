/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// Aborting a fetch must still close the connection after GC ran in between
// (the request's dependent abort signal must not be collected while the
// response body is live); see run.sh (needs --v8-flags=--expose-gc).
const server = Deno.listen({ port: 0 });
const port = server.addr.port;
let phase = "fetch";
let closedIn = null;
(async () => {
  const conn = await server.accept();
  const buf = new Uint8Array(4096);
  await conn.read(buf);
  await conn.write(
    new TextEncoder().encode(
      "HTTP/1.1 200 OK\r\ncontent-type: text/plain\r\ntransfer-encoding: chunked\r\n\r\n5\r\nhello\r\n",
    ),
  );
  try {
    while ((await conn.read(buf)) !== null);
  } catch {
    /* reset */
  }
  closedIn ??= phase;
})();

const controller = new AbortController();
const res = await (async () =>
  await fetch(`http://127.0.0.1:${port}/`, {
    signal: controller.signal,
    keepalive: true,
  }))();
phase = "gc";
for (let i = 0; i < 5; i++) {
  gc({ type: "major", execution: "sync" });
  await new Promise((r) => setTimeout(r, 20));
}
if (closedIn !== null) throw new Error(`closed early, during ${closedIn}`);
phase = "abort";
controller.abort();
await new Promise((r) => setTimeout(r, 300));
if (closedIn !== "abort") throw new Error(`not closed by abort: ${closedIn}`);
try {
  await res.text();
  throw new Error("body read should fail");
} catch (e) {
  if (e.name !== "AbortError") throw e;
}
server.close();
console.log("ok");
