/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// A chunked request body is not read ahead of a slow consumer without bound (denoland/deno#37210):
// the client must not be able to push far more than the handler has consumed. The handler stops reading
// for 300 ms: bounded, the client stays about 2 MiB ahead (the socket buffers and the 64 KiB read-ahead);
// unbounded, it sends the whole 32 MiB in that time (about 130 ms when nothing holds it back).
import { assert, assertEquals } from "./assert.ts";

const payloadSize = 32 * 1024 * 1024;
const chunkSize = 1024;
const slowReads = 600;
const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));
const listening = Promise.withResolvers<number>();
const serverReadDone = Promise.withResolvers<number>();
let pulled = 0;
let leadAtSlowPause = 0;

const server = Deno.serve(
  {
    port: 0,
    hostname: "127.0.0.1",
    onListen: ({ port }) => listening.resolve(port),
  },
  async (req) => {
    const reader = req.body!.getReader();
    let read = 0;
    for (let i = 0; i < slowReads; i++) {
      const r = await reader.read();
      if (r.done) break;
      read += r.value.byteLength;
      if (i % 10 === 0) await delay(1);
    }
    await delay(300);
    leadAtSlowPause = pulled - read;
    while (true) {
      const r = await reader.read();
      if (r.done) break;
      read += r.value.byteLength;
    }
    serverReadDone.resolve(read);
    return new Response("ok");
  },
);

const port = await listening.promise;
const chunk = new Uint8Array(chunkSize).fill(0x61);
const body = new ReadableStream<Uint8Array>(
  {
    pull(controller) {
      if (pulled >= payloadSize) {
        controller.close();
        return;
      }
      controller.enqueue(chunk.slice());
      pulled += chunk.byteLength;
    },
  },
  { highWaterMark: 0 },
);

const res = await fetch(`http://127.0.0.1:${port}/`, { method: "POST", body });
assertEquals(await res.text(), "ok");
assertEquals(await serverReadDone.promise, payloadSize);
assert(
  leadAtSlowPause < 8 * 1024 * 1024,
  `expected bounded client lead, got ${leadAtSlowPause} bytes`,
);
await server.shutdown();
console.log("ok");
