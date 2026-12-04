// Issue 37049 (adapted): Deno.serve (HTTP/1.1) reads the unread request body
// in full after responding, even when it sends connection: close.
// The original repro used node:net; this uses Deno.connect for a raw client
// (node compat is removed in this fork). Body size reduced from 64 MiB to
// 16 MiB to stay bounded; framing/counting logic is the same.
const TOTAL = 16 * 1024 * 1024;
const FIRST = 64 * 1024;
const PUMP_MS = 5000;

const handler = async (req) => {
  const path = new URL(req.url).pathname;
  if (path === "/health") return new Response("ok");
  if (path.startsWith("/partial")) {
    const reader = req.body.getReader();
    await reader.read(); // read one chunk, leave the rest
    if (path.endsWith("/cancel")) await reader.cancel();
    else reader.releaseLock();
  }
  const headers = new URL(req.url).searchParams.has("close")
    ? { connection: "close" }
    : {};
  return new Response("too large", { status: 413, headers });
};

const server = Deno.serve(
  { port: 0, hostname: "127.0.0.1", onListen() {} },
  handler,
);
const port = server.addr.port;

const dec = new TextDecoder("latin1");
function timeout(ms) {
  let t;
  const p = new Promise((_, reject) => {
    t = setTimeout(() => reject(new Error("timeout")), ms);
  });
  return { p, cancel: () => clearTimeout(t) };
}
async function race(p, ms) {
  const t = timeout(ms);
  try {
    return await Promise.race([p, t.p]);
  } finally {
    t.cancel();
  }
}
function parseHead(raw) {
  const idx = raw.indexOf("\r\n\r\n");
  const head = idx === -1 ? raw : raw.slice(0, idx);
  const [statusLine, ...lines] = head.split("\r\n");
  const headers = {};
  for (const line of lines) {
    const i = line.indexOf(":");
    if (i === -1) continue;
    const name = line.slice(0, i).trim().toLowerCase();
    (headers[name] ??= []).push(line.slice(i + 1).trim());
  }
  return { statusLine: statusLine ?? "", headers };
}
// Reads response head and its content-length body.
async function readResponse(conn, ms) {
  const deadline = Date.now() + ms;
  const chunks = [];
  let raw = "";
  while (!raw.includes("\r\n\r\n")) {
    const remain = deadline - Date.now();
    if (remain <= 0) return { end: "timeout", raw };
    const buf = new Uint8Array(8192);
    let n;
    try {
      n = await race(conn.read(buf), remain);
    } catch (e) {
      return { end: e.message, raw };
    }
    if (n === null) return { end: "fin", raw };
    raw += dec.decode(buf.subarray(0, n));
  }
  const parsed = parseHead(raw);
  const idx = raw.indexOf("\r\n\r\n");
  const have = raw.length - idx - 4;
  const want = Number(parsed.headers["content-length"]?.[0] ?? "0");
  while (have < want) {
    const remain = deadline - Date.now();
    if (remain <= 0) return { ...parsed, end: "timeout", raw };
    const buf = new Uint8Array(8192);
    let n;
    try {
      n = await race(conn.read(buf), remain);
    } catch (e) {
      return { ...parsed, end: e.message, raw };
    }
    if (n === null) return { ...parsed, end: "fin", raw };
    raw += dec.decode(buf.subarray(0, n));
    if (raw.length - idx - 4 >= want) break;
  }
  return { ...parsed, end: "open", raw };
}
async function writeAll(conn, data, ms) {
  let written = 0;
  while (written < data.byteLength) {
    const n = await race(
      conn.write(data.subarray(written, Math.min(written + 1024 * 1024, data.byteLength))),
      ms,
    );
    written += n;
    if (n === 0) break;
  }
  return written;
}
function mib(n) {
  return (n / 1024 / 1024).toFixed(2) + " MiB";
}

async function runCase(path, framing) {
  const conn = await Deno.connect({ hostname: "127.0.0.1", port });
  try {
    const head = framing === "content-length"
      ? `POST ${path} HTTP/1.1\r\nHost: x\r\nContent-Length: ${TOTAL}\r\n\r\n`
      : `POST ${path} HTTP/1.1\r\nHost: x\r\nTransfer-Encoding: chunked\r\n\r\n${TOTAL.toString(16)}\r\n`;
    await writeAll(conn, new TextEncoder().encode(head), 2000);
    await writeAll(conn, new Uint8Array(FIRST).fill(0x61), 2000);
    const response = await readResponse(conn, 3000);

    const remaining = TOTAL - FIRST;
    const started = Date.now();
    let flushed = 0, end = "complete", err = "";
    try {
      flushed = await writeAll(conn, new Uint8Array(remaining).fill(0x61), PUMP_MS);
      if (framing === "chunked") await writeAll(conn, new TextEncoder().encode("\r\n0\r\n\r\n"), 2000);
    } catch (e) {
      end = e.message === "timeout" ? "timeout" : "error";
      err = e.message;
    }
    let reuse = "n/a";
    if (end === "complete") {
      try {
        await writeAll(conn, new TextEncoder().encode("GET /health HTTP/1.1\r\nHost: x\r\n\r\n"), 2000);
        const second = await readResponse(conn, 1500);
        reuse = second.end === "open" ? second.statusLine : `${second.end}${err ? ` (${err})` : ""}`;
      } catch (e) {
        reuse = `error (${e.message})`;
      }
    }
    console.log(`\n== ${path} (${framing})`);
    console.log(`response: ${response.statusLine} | connection: ${JSON.stringify(response.headers["connection"] ?? null)}`);
    console.log(
      `rest of body: ${mib(flushed + FIRST)} of ${mib(TOTAL)} accepted in ${Date.now() - started} ms, then ${end}${err ? ` (${err})` : ""}`,
    );
    console.log(`next request on the same connection: ${reuse}`);
  } finally {
    try { conn.close(); } catch (_) { /* ignore */ }
  }
}

console.log(`de-runtime ${Deno.version.deno} / V8 ${Deno.version.v8}`);
for (const path of ["/untouched", "/partial", "/partial/cancel", "/partial/cancel?close"]) {
  await runCase(path, "content-length");
}
await server.shutdown();
console.log("done");
