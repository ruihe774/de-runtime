// Supplementary probe for denoland/deno#36833: send an RFC 8441 extended
// CONNECT (:protocol: websocket) request over a loopback h2 TLS connection and
// record how the Deno.serve h2 backend responds. The server does not advertise
// SETTINGS_ENABLE_CONNECT_PROTOCOL (see repro.js settings mode), so a client
// that reaches h2 cannot complete the WebSocket handshake.
//
// Usage: de-runtime run --allow-net=127.0.0.1 --allow-read=<case> h2_connect_probe.js
const dir = new URL(".", import.meta.url);
const cert = Deno.readTextFileSync(new URL("cert.pem", dir));
const key = Deno.readTextFileSync(new URL("key.pem", dir));
const encoder = new TextEncoder();

function withTimeout(p, ms, label) {
  let timer;
  return Promise.race([
    p.finally(() => clearTimeout(timer)),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`timeout: ${label}`)), ms);
    }),
  ]);
}

function readExact(conn, n) {
  const buf = new Uint8Array(n);
  let off = 0;
  return (async () => {
    while (off < n) {
      const r = await conn.read(buf.subarray(off));
      if (r === null) throw new Error("unexpected EOF");
      off += r;
    }
    return buf;
  })();
}

async function writeAll(conn, data) {
  let off = 0;
  while (off < data.byteLength) off += await conn.write(data.subarray(off));
}

// HPACK literal header field without indexing, new name (RFC 7541 6.2.2).
function hpackLiteral(name, value) {
  const n = encoder.encode(name);
  const v = encoder.encode(value);
  return [0x00, n.length, ...n, v.length, ...v];
}

function frame(type, flags, streamId, payload) {
  const len = payload.length;
  return new Uint8Array([
    (len >> 16) & 0xff,
    (len >> 8) & 0xff,
    len & 0xff,
    type,
    flags,
    (streamId >> 24) & 0x7f,
    (streamId >> 16) & 0xff,
    (streamId >> 8) & 0xff,
    streamId & 0xff,
    ...payload,
  ]);
}

const server = Deno.serve({
  hostname: "127.0.0.1",
  port: 0,
  cert,
  key,
}, (req) => {
  console.log(`server_handler_method=${req.method} upgrade=${req.headers.get("upgrade")}`);
  if (req.headers.get("upgrade")?.toLowerCase() === "websocket") {
    const { socket, response } = Deno.upgradeWebSocket(req);
    socket.onmessage = (e) => socket.send(`echo:${e.data}`);
    return response;
  }
  return new Response("ok");
});

const port = server.addr.port;
console.log(`server_port=${port}`);
await new Promise((r) => setTimeout(r, 50));

const conn = await Deno.connectTls({
  hostname: "127.0.0.1",
  port,
  caCerts: [cert],
  alpnProtocols: ["h2"],
});
const hs = await conn.handshake();
console.log(`alpn=${JSON.stringify(hs.alpnProtocol)}`);
await writeAll(conn, encoder.encode("PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n"));
await writeAll(conn, frame(0x04, 0x00, 0, [])); // client SETTINGS

// Wait for the server SETTINGS (and its ACK of ours if it comes first).
for (let i = 0; i < 2; i++) {
  const h = await withTimeout(readExact(conn, 9), 2000, "settings frame");
  const length = (h[0] << 16) | (h[1] << 8) | h[2];
  const type = h[3];
  const payload = length ? await readExact(conn, length) : new Uint8Array(0);
  console.log(`pre_frame type=${type} flags=${h[4]} len=${length}`);
  if (type === 0x04 && !(h[4] & 0x1)) {
    const ids = [];
    for (let j = 0; j + 6 <= payload.length; j += 6) {
      ids.push((payload[j] << 8) | payload[j + 1]);
    }
    console.log(`server_settings_ids=${JSON.stringify(ids)}`);
    break;
  }
}

const headerBlock = [
  ...hpackLiteral(":method", "CONNECT"),
  ...hpackLiteral(":protocol", "websocket"),
  ...hpackLiteral(":scheme", "https"),
  ...hpackLiteral(":authority", `127.0.0.1:${port}`),
  ...hpackLiteral(":path", "/ws"),
  ...hpackLiteral("sec-websocket-version", "13"),
];
await writeAll(conn, frame(0x01, 0x05, 1, headerBlock)); // HEADERS END_STREAM|END_HEADERS
console.log(`sent_extended_connect_stream=1 header_bytes=${headerBlock.length}`);

const types = { 0: "DATA", 1: "HEADERS", 2: "PRIORITY", 3: "RST_STREAM", 4: "SETTINGS", 5: "PUSH_PROMISE", 6: "PING", 7: "GOAWAY", 8: "WINDOW_UPDATE", 9: "CONTINUATION" };
try {
  for (let i = 0; i < 6; i++) {
    const h = await withTimeout(readExact(conn, 9), 2000, "response frame");
    const length = (h[0] << 16) | (h[1] << 8) | h[2];
    const type = h[3];
    const flags = h[4];
    const streamId = ((h[5] & 0x7f) << 24) | (h[6] << 16) | (h[7] << 8) | h[8];
    const payload = length ? await readExact(conn, length) : new Uint8Array(0);
    let extra = "";
    if (type === 0x03 && payload.length >= 4) {
      const err = ((payload[0] << 24) | (payload[1] << 16) | (payload[2] << 8) | payload[3]) >>> 0;
      extra = ` error_code=0x${err.toString(16)}`;
    } else if (type === 0x01) {
      extra = " (response headers)";
    }
    console.log(`frame type=${types[type] ?? type} flags=${flags} stream=${streamId} len=${length}${extra}`);
    if (type === 0x03 || type === 0x07) break;
  }
} catch (e) {
  console.log(`response_read_stopped=${e.message}`);
}

try { conn.close(); } catch { /* ignore */ }
await server.shutdown();
console.log("done");
