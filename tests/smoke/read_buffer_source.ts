/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// Conn.read, FsFile.read/readSync and Stdin.read take any BufferSource (typed
// array, DataView or ArrayBuffer), like the ops underneath, not only Uint8Array.
import { assertEquals } from "./assert.ts";

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

// Conn.read
const listener = Deno.listen({ hostname: "127.0.0.1", port: 0 });
const accepted = listener.accept();
const client = await Deno.connect({
  hostname: "127.0.0.1",
  port: (listener.addr as Deno.NetAddr).port,
});
const server = await accepted;
await server.write(new TextEncoder().encode("abcdefghij"));

const backing = new ArrayBuffer(8);
const view = new DataView(backing, 2, 3);
assertEquals(await client.read(view), 3);
assertEquals(text(new Uint8Array(backing, 2, 3)), "abc");

const buffer = new ArrayBuffer(3);
assertEquals(await client.read(buffer), 3);
assertEquals(text(new Uint8Array(buffer)), "def");

// A typed array that is not a Uint8Array: the byte length counts, not the length.
const words = new Uint16Array(2);
assertEquals(await client.read(words), 4);
assertEquals(text(new Uint8Array(words.buffer)), "ghij");

// An empty buffer of any kind reads nothing.
assertEquals(await client.read(new DataView(new ArrayBuffer(0))), 0);
assertEquals(await client.read(new ArrayBuffer(0)), 0);
client.close();
server.close();
listener.close();

// FsFile.read and readSync
const path = await Deno.makeTempFile();
try {
  await Deno.writeTextFile(path, "0123456789");
  using file = await Deno.open(path);
  const sync = new DataView(new ArrayBuffer(4));
  assertEquals(file.readSync(sync), 4);
  assertEquals(text(new Uint8Array(sync.buffer)), "0123");
  const async = new ArrayBuffer(4);
  assertEquals(await file.read(async), 4);
  assertEquals(text(new Uint8Array(async)), "4567");
  assertEquals(file.readSync(new ArrayBuffer(0)), 0);
} finally {
  await Deno.remove(path);
}
// Anything that is not a BufferSource is a TypeError, never a fresh buffer.
{
  using file = await Deno.open(import.meta.filename!);
  for (const bad of [5, [0, 0, 0], "abc", { length: 4 }, null, undefined]) {
    let error: unknown;
    try {
      file.readSync(bad as unknown as Uint8Array);
    } catch (e) {
      error = e;
    }
    if (!(error instanceof TypeError)) {
      throw new Error(`readSync(${String(bad)}) did not throw a TypeError`);
    }
  }
  const x = (
    Deno as unknown as {
      x: { crypto: { timingSafeEqual(a: unknown, b: unknown): boolean } };
    }
  ).x.crypto;
  for (const bad of [5, [1, 2], "abc", null]) {
    let error: unknown;
    try {
      x.timingSafeEqual(bad, new Uint8Array(1));
    } catch (e) {
      error = e;
    }
    if (!(error instanceof TypeError)) {
      throw new Error(
        `timingSafeEqual(${String(bad)}) did not throw a TypeError`,
      );
    }
  }
}
console.log("ok");
