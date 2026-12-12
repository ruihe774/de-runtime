// Issue 36966: Deno.serve (HTTP/1.1) -- reading the request body in the
// background alongside a streamed response stops and never resumes.
// Adapted from the original node:net repro (node: compat is removed in this
// fork): server and raw HTTP/1.1 client live in the same process, the client
// uses Deno.connect.
// Usage: repro.js static|stream
const streamed = Deno.args[0] === "stream";
const MiB = 1024 * 1024;
let bgRead = 0;

const server = Deno.serve(
  { port: 0, hostname: "127.0.0.1", onListen: () => {} },
  async (req) => {
    const reader = req.body.getReader();
    let first = 0;
    while (first <= 256 * 1024) {
      const x = await reader.read();
      if (x.done) break;
      first += x.value.byteLength;
    }
    bgRead = first;
    (async () => {
      try {
        for (;;) {
          const x = await reader.read();
          if (x.done) break;
          bgRead += x.value.byteLength;
        }
      } catch (e) {
        console.log("bg error", e?.message);
      }
    })();
    const size = MiB;
    if (!streamed) {
      return new Response(new Uint8Array(size), { status: 412 });
    }
    let left = size;
    return new Response(
      new ReadableStream({
        pull(c) {
          const n = Math.min(65536, left);
          left -= n;
          c.enqueue(new Uint8Array(n));
          if (left === 0) c.close();
        },
      }),
      { status: 412, headers: { "Content-Length": String(size) } },
    );
  },
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function writeAll(conn, data) {
  let off = 0;
  while (off < data.byteLength) {
    off += await conn.write(data.subarray(off));
  }
}
const total = 8 * MiB;
const conn = await Deno.connect({ hostname: "127.0.0.1", port: server.addr.port });
let got = 0;
let closed = false;
const errors = [];
(async () => {
  const buf = new Uint8Array(65536);
  try {
    for (;;) {
      const n = await conn.read(buf);
      if (n === null) {
        closed = true;
        break;
      }
      got += n;
    }
  } catch (e) {
    errors.push(e?.message ?? String(e));
  }
})();

const head = new TextEncoder().encode(
  `PUT / HTTP/1.1\r\nHost: x\r\nContent-Length: ${total}\r\n\r\n`,
);
const first = new Uint8Array(MiB);
await writeAll(conn, head);
await writeAll(conn, first);

const t0 = Date.now();
while (got < MiB && Date.now() - t0 < 5000) await sleep(10);
console.log(
  streamed ? "streamed answer:" : "static answer:",
  "answer bytes", got, "after", Date.now() - t0, "ms",
);

const rest = new Uint8Array(total - MiB);
const writeDone = await Promise.race([
  writeAll(conn, rest).then(() => true),
  sleep(5000).then(() => false),
]);
if (!writeDone) console.log("client: remaining body write still blocked after 5s");

const t1 = Date.now();
while (!closed && Date.now() - t1 < 5000) await sleep(10);
console.log(
  "  body read by server", bgRead, "of", total,
  "| connection closed", closed,
  "| client errors", errors.join(",") || "none",
);
conn.close();
await Promise.race([server.shutdown(), sleep(1000)]);
Deno.exit(0);
