// Issue 26866: WebSocketStream handshake duplicates/overrides the User-Agent.
//
// A loopback TCP server captures the raw HTTP upgrade request that
// WebSocketStream sends, then answers 400 (we only need the request bytes).
// The client request sets a custom User-Agent header via the `headers` option.

const listener = Deno.listen({ hostname: "127.0.0.1", port: 0 });
const { port } = listener.addr;

const server = (async () => {
  const conn = await listener.accept();
  const chunks = [];
  const buf = new Uint8Array(4096);
  let raw = "";
  while (!raw.includes("\r\n\r\n")) {
    const n = await conn.read(buf);
    if (n === null) break;
    chunks.push(buf.slice(0, n));
    raw = new TextDecoder().decode(
      chunks.reduce((acc, c) => {
        const out = new Uint8Array(acc.length + c.length);
        out.set(acc);
        out.set(c, acc.length);
        return out;
      }, new Uint8Array()),
    );
  }
  console.log("--- raw request ---");
  console.log(raw.split("\r\n").join("\n"));
  console.log("--- end request ---");
  const ua = raw
    .split("\r\n")
    .filter((l) => l.toLowerCase().startsWith("user-agent:"));
  console.log("user-agent header count: " + ua.length);
  console.log("user-agent header lines: " + JSON.stringify(ua));
  // Deliberately reject the upgrade; the request was already sent.
  await conn.write(
    new TextEncoder().encode(
      "HTTP/1.1 400 Bad Request\r\ncontent-length: 0\r\nconnection: close\r\n\r\n",
    ),
  );
  try {
    conn.close();
  } catch {
    // already closed by peer
  }
})();

try {
  // `--no-ua` runs the negative control (no custom User-Agent).
  const uaHeaders = Deno.args.includes("--no-ua")
    ? undefined
    : { "User-Agent": "My-UA" };
  const wss = new WebSocketStream(`ws://127.0.0.1:${port}/`, {
    headers: uaHeaders,
  });
  wss.closed.catch(() => {}); // the server rejects the upgrade on purpose
  await wss.opened;
  console.log("unexpected: connected");
} catch (e) {
  console.log("client (expected to fail after capture): " + e.name + ": " + e.message);
}

await server;
listener.close();
