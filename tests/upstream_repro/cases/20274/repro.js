// Issue 20274: a streamed fetch upload that sets an explicit content-length
// header is sent with transfer-encoding: chunked instead of content-length,
// and a stream shorter/longer than the declared content-length is not rejected.
// Adapted to the retained surface: no test runner / node; local Deno.serve
// echo server + Web ReadableStream body.
const server = Deno.serve(
  { port: 0, hostname: "127.0.0.1", onListen() {} },
  async (req) => {
    const te = req.headers.get("transfer-encoding");
    const cl = req.headers.get("content-length");
    let len = -1;
    let readError = null;
    try {
      const buf = new Uint8Array(await req.arrayBuffer());
      len = buf.byteLength;
    } catch (e) {
      readError = String(e);
    }
    const payload = JSON.stringify({
      path: new URL(req.url).pathname,
      transfer_encoding: te,
      content_length: cl,
      body_bytes: len,
      read_error: readError,
    });
    return new Response(payload, {
      headers: { "content-type": "application/json" },
    });
  },
);
const port = server.addr.port;
const base = `http://127.0.0.1:${port}`;

function streamOf(chunks) {
  return new ReadableStream({
    start(controller) {
      for (const c of chunks) controller.enqueue(c);
      controller.close();
    },
  });
}

async function attempt(name, payloadBytes, declaredLength) {
  const chunk = new Uint8Array(payloadBytes).fill(0x61);
  const headers = { "content-type": "application/octet-stream" };
  if (declaredLength !== null) headers["content-length"] = String(declaredLength);
  try {
    const res = await fetch(`${base}/${name}`, {
      method: "POST",
      headers,
      body: streamOf([chunk]),
    });
    console.log(`${name}: response ${res.status} ${await res.text()}`);
  } catch (e) {
    console.log(`${name}: fetch threw: ${e.name}: ${e.message}`);
  }
}

// 1. matching content-length (10 bytes), stream body
await attempt("matching-cl", 10, 10);
// 2. declared content-length smaller than the stream (5 declared, 10 sent)
await attempt("short-cl", 10, 5);
// 3. declared content-length larger than the stream (20 declared, 10 sent)
await attempt("long-cl", 10, 20);
// 4. no content-length, stream body (baseline: chunked is fine here)
await attempt("no-cl", 10, null);

await server.shutdown();
console.log("done");
