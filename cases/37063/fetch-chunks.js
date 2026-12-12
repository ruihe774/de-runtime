// Issue 37063: chunked fetch response body pins a 64 KiB backing buffer per
// read chunk. Adapted from the issue's self-contained repro, scaled down to a
// 1 MiB body so the measurement is bounded.
//
// Usage: de-runtime run --allow-net=127.0.0.1 fetch-chunks.js <chunkBytes> <withContentLength:0|1>

const CH = Number(Deno.args[0] ?? 1000);
const withLen = Deno.args[1] === "1";
const BODY_SIZE = 1024 * 1024; // 1 MiB
const body = new Uint8Array(BODY_SIZE).fill(0x61);

const server = Deno.serve(
  { hostname: "127.0.0.1", port: 0, onListen: () => {} },
  () => {
    let off = 0;
    const stream = new ReadableStream({
      pull(c) {
        if (off >= body.length) return c.close();
        c.enqueue(body.subarray(off, off + CH));
        off += CH;
      },
    });
    const headers = {};
    if (withLen) headers["content-length"] = String(body.length);
    return new Response(stream, { headers });
  },
);

const res = await fetch(`http://127.0.0.1:${server.addr.port}/`);
const reader = res.body.getReader();
const held = [];
const bufs = new Set();
while (true) {
  const { done, value } = await reader.read();
  if (done) break;
  bufs.add(value.buffer);
  held.push(value);
}
let backing = 0;
let minBacking = Infinity;
let maxBacking = 0;
for (const b of bufs) {
  backing += b.byteLength;
  if (b.byteLength < minBacking) minBacking = b.byteLength;
  if (b.byteLength > maxBacking) maxBacking = b.byteLength;
}
let maxChunk = 0;
for (const v of held) if (v.byteLength > maxChunk) maxChunk = v.byteLength;
console.log(JSON.stringify({
  chunkBytes: CH,
  withContentLength: withLen,
  bodyBytes: BODY_SIZE,
  reads: held.length,
  distinctBuffers: bufs.size,
  maxValueByteLength: maxChunk,
  minBackingByteLength: minBacking,
  maxBackingByteLength: maxBacking,
  backingBytes: backing,
  backingMiB: backing / 2 ** 20,
}));
await server.shutdown();
