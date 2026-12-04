// Adapted repro for denoland/deno#36833.
// Claim: Deno.serve's HTTP/2 backend never advertises
// SETTINGS_ENABLE_CONNECT_PROTOCOL=1 (RFC 8441), so h2 extended CONNECT for
// WebSocket is unavailable server-side.
//
// Mode "settings": open a loopback TLS connection with ALPN h2, send the h2
// client preface + an empty SETTINGS frame, then parse the server's SETTINGS.
// Mode "websocket": end-to-end Deno WebSocket client against this Deno server.
//
// Usage: de-runtime run --allow-net=127.0.0.1 --allow-read=<case> repro.js <mode>
const mode = Deno.args[0] ?? "settings";
const dir = new URL(".", import.meta.url);
const cert = Deno.readTextFileSync(new URL("cert.pem", dir));
const key = Deno.readTextFileSync(new URL("key.pem", dir));

const encoder = new TextEncoder();
const decoder = new TextDecoder();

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
  while (off < data.byteLength) {
    off += await conn.write(data.subarray(off));
  }
}

const server = Deno.serve({
  hostname: "127.0.0.1",
  port: 0,
  cert,
  key,
}, (req) => {
  if (mode === "websocket") {
    console.log(
      `server_req method=${req.method} upgrade=${req.headers.get("upgrade")}`,
    );
  }
  if (req.headers.get("upgrade")?.toLowerCase() === "websocket") {
    const { socket, response } = Deno.upgradeWebSocket(req);
    socket.onmessage = (e) => socket.send(`echo:${e.data}`);
    return response;
  }
  return new Response("ok");
});

const port = server.addr.port;
console.log(`server_port=${port} mode=${mode}`);
await new Promise((r) => setTimeout(r, 50)); // let the listener settle

if (mode === "settings") {
  const conn = await Deno.connectTls({
    hostname: "127.0.0.1",
    port,
    caCerts: [cert],
    alpnProtocols: ["h2"],
  });
  const hs = await conn.handshake();
  console.log(`alpn=${JSON.stringify(hs.alpnProtocol)}`);

  // HTTP/2 connection preface followed by an empty SETTINGS frame.
  await writeAll(conn, encoder.encode("PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n"));
  await writeAll(conn, new Uint8Array([0, 0, 0, 0x04, 0x00, 0, 0, 0, 0]));

  const found = [];
  try {
    for (let frame = 0; frame < 4; frame++) {
      const header = await withTimeout(readExact(conn, 9), 2000, "frame header");
      const length = (header[0] << 16) | (header[1] << 8) | header[2];
      const type = header[3];
      const flags = header[4];
      const streamId = ((header[5] & 0x7f) << 24) | (header[6] << 16) |
        (header[7] << 8) | header[8];
      const payload = length ? await withTimeout(readExact(conn, length), 2000, "frame payload") : new Uint8Array(0);
      console.log(`frame type=${type} flags=${flags} stream=${streamId} len=${length}`);
      if (type === 0x04) {
        const settings = {};
        for (let i = 0; i + 6 <= payload.length; i += 6) {
          const id = (payload[i] << 8) | payload[i + 1];
          const value = ((payload[i + 2] << 24) | (payload[i + 3] << 16) |
            (payload[i + 4] << 8) | payload[i + 5]) >>> 0;
          settings[id] = value;
        }
        found.push(settings);
        console.log(`settings=${JSON.stringify(settings)}`);
      }
      if (found.length > 0) break;
    }
  } catch (e) {
    console.log(`read_stopped=${e.message}`);
  }
  const s = found[0] ?? {};
  // h2 setting ids: 1 HEADER_TABLE_SIZE, 2 ENABLE_PUSH, 3 MAX_CONCURRENT_STREAMS,
  // 4 INITIAL_WINDOW_SIZE, 5 MAX_FRAME_SIZE, 8 ENABLE_CONNECT_PROTOCOL.
  console.log(`has_known_settings=${3 in s || 4 in s || 5 in s}`);
  console.log(`enable_connect_protocol=${8 in s ? s[8] : "absent"}`);
  try { conn.close(); } catch { /* ignore */ }
} else {
  const result = await withTimeout(new Promise((resolve) => {
    const ws = new WebSocket(`wss://127.0.0.1:${port}/ws`);
    const finish = (v) => resolve(v);
    ws.onopen = () => ws.send("hello");
    ws.onmessage = (e) => finish({ ok: true, message: e.data });
    ws.onerror = (e) => finish({ ok: false, error: String(e.message ?? e.type) });
    ws.onclose = (e) => finish({ ok: false, closed: `${e.code} ${e.reason}` });
  }), 4000, "websocket").catch((e) => ({ ok: false, error: e.message }));
  console.log(`websocket_result=${JSON.stringify(result)}`);
}

await server.shutdown();
console.log("done");
