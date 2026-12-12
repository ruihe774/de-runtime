// Issue 26554: Deno.serve / HTTP/1.1 must answer 400 to a request with no
// Host header (RFC 9112 s3.2), and to duplicate Host headers. The handler
// itself cannot enforce this (HTTP/2 has no Host and no version is exposed),
// so this is a server-level check.
const enc = new TextEncoder();
const dec = new TextDecoder();

const server = Deno.serve({
  hostname: "127.0.0.1",
  port: 0,
  onListen() {},
}, (req) => {
  const body = JSON.stringify({
    url: req.url,
    host: req.headers.get("host"),
  });
  return new Response(body, {
    headers: { "content-type": "application/json" },
  });
});

const port = server.addr.port;

function concat(chunks) {
  let len = 0;
  for (const c of chunks) len += c.length;
  const out = new Uint8Array(len);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

async function rawRequest(text) {
  const conn = await Deno.connect({ hostname: "127.0.0.1", port });
  try {
    await conn.write(enc.encode(text));
    const chunks = [];
    const buf = new Uint8Array(4096);
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline) {
      const n = await Promise.race([
        conn.read(buf),
        new Promise((r) => setTimeout(() => r("timeout"), 3000)),
      ]);
      if (n === "timeout" || n === null) break;
      chunks.push(buf.slice(0, n));
    }
    const raw = dec.decode(concat(chunks));
    const idx = raw.indexOf("\r\n\r\n");
    const head = idx === -1 ? raw : raw.slice(0, idx);
    const body = idx === -1 ? "" : raw.slice(idx + 4);
    const statusLine = head.split("\r\n")[0] ?? "";
    return { statusLine, body };
  } finally {
    try {
      conn.close();
    } catch { /* already closed */ }
  }
}

const results = [];
results.push({
  request: "missing Host (HTTP/1.1 GET)",
  ...(await rawRequest(
    "GET /p HTTP/1.1\r\nConnection: close\r\n\r\n",
  )),
});
results.push({
  request: "duplicate Host (HTTP/1.1 GET)",
  ...(await rawRequest(
    "GET /p HTTP/1.1\r\nHost: a.example\r\nHost: b.example\r\nConnection: close\r\n\r\n",
  )),
});
results.push({
  request: "valid single Host (control)",
  ...(await rawRequest(
    "GET /p HTTP/1.1\r\nHost: example.test\r\nConnection: close\r\n\r\n",
  )),
});
results.push({
  request: "HTTP/1.0 no Host (control, legal)",
  ...(await rawRequest("GET /p HTTP/1.0\r\nConnection: close\r\n\r\n")),
});

for (const r of results) {
  console.log(JSON.stringify(r));
}

await server.shutdown();
