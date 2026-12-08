/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// Streams backed by a resource hand a default reader an exactly sized chunk: a short read must not
// pin the whole auto-allocated 64 KiB buffer (denoland/deno#37063). BYOB readers keep their buffer.
import { assert, assertEquals } from "./assert.ts";

const path = await Deno.makeTempFile();
try {
  await Deno.writeFile(path, new Uint8Array([1, 2, 3, 4, 5]));

  using file = await Deno.open(path);
  const reader = file.readable.getReader();
  const { value } = await reader.read();
  assert(value !== undefined);
  assertEquals(value.byteLength, 5, "chunk length");
  assertEquals(
    value.buffer.byteLength,
    5,
    "default reader chunk buffer is compact",
  );
  assertEquals(Array.from(value), [1, 2, 3, 4, 5]);
  reader.releaseLock();

  using file2 = await Deno.open(path);
  const byob = file2.readable.getReader({ mode: "byob" });
  const supplied = new Uint8Array(1024);
  const r = await byob.read(supplied);
  assert(r.value !== undefined);
  assertEquals(r.value.byteLength, 5, "byob length");
  assertEquals(
    r.value.buffer.byteLength,
    1024,
    "byob keeps the supplied buffer",
  );
} finally {
  await Deno.remove(path);
}

// The unrefable variant (TCP connections, child process stdio) does the same.
{
  const listener = Deno.listen({ hostname: "127.0.0.1", port: 0 });
  const accepted = listener.accept().then(async (conn) => {
    await conn.write(new Uint8Array([6, 7, 8]));
    return conn;
  });
  using conn = await Deno.connect({
    hostname: "127.0.0.1",
    port: (listener.addr as Deno.NetAddr).port,
  });
  const reader = conn.readable.getReader();
  const { value } = await reader.read();
  assert(value !== undefined);
  assertEquals(Array.from(value), [6, 7, 8]);
  assertEquals(
    value.buffer.byteLength,
    3,
    "TCP default reader chunk buffer is compact",
  );
  reader.releaseLock();
  (await accepted).close();
  listener.close();
}

// A chunked fetch body is compact too.
const server = Deno.serve(
  { hostname: "127.0.0.1", port: 0, onListen() {} },
  () => {
    const enc = new TextEncoder();
    return new Response(
      new ReadableStream({
        async start(c) {
          for (let i = 0; i < 3; i++) {
            c.enqueue(enc.encode("chunk"));
            await new Promise((r) => setTimeout(r, 20));
          }
          c.close();
        },
      }),
    );
  },
);
const res = await fetch(`http://127.0.0.1:${server.addr.port}/`);
const chunks: Uint8Array[] = [];
for await (const c of res.body!) chunks.push(c);
assert(chunks.length > 0);
for (const c of chunks) {
  assertEquals(
    c.buffer.byteLength,
    c.byteLength,
    "fetch chunk buffer is compact",
  );
}
await server.shutdown();
console.log("ok");
