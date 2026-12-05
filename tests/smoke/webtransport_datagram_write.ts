/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// datagrams.writable accepts any BufferSource and sends the bytes it represents
// (https://w3c.github.io/webtransport/#writedatagrams); anything else is
// rejected with a TypeError.
import { assert, assertEquals } from "./assert.ts";

const watchdog = setTimeout(() => {
  console.error("timed out: a datagram never arrived");
  Deno.exit(1);
}, 60_000);

const certUrl = new URL("../testdata/tls/localhost.crt", import.meta.url);
const keyUrl = new URL("../testdata/tls/localhost.key", import.meta.url);
const cert = Deno.readTextFileSync(certUrl);
const certDer = Uint8Array.from(
  atob(cert.split("\n").slice(1, -2).join("")),
  (c) => c.charCodeAt(0),
);
const certHash = await crypto.subtle.digest("SHA-256", certDer);

const server = new Deno.QuicEndpoint({ hostname: "localhost", port: 0 });
const listener = server.listen({
  cert,
  key: Deno.readTextFileSync(keyUrl),
  alpnProtocols: ["h3"],
});

const received: Promise<Uint8Array[]> = (async () => {
  for await (const incoming of listener) {
    const wt = await Deno.upgradeWebTransport(await incoming.accept());
    await wt.ready;
    const reader = wt.datagrams.readable.getReader();
    const datagrams: Uint8Array[] = [];
    // One datagram per valid write below.
    while (datagrams.length < 5) {
      const { value, done } = await reader.read();
      if (done) break;
      datagrams.push(new Uint8Array(value));
    }
    return datagrams;
  }
  return [];
})();

const client = new WebTransport(
  "https://localhost:" + server.addr.port + "/path",
  { serverCertificateHashes: [{ algorithm: "sha-256", value: certHash }] },
);
await client.ready;

const writer = client.datagrams.writable.getWriter();
const bytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
const writes: unknown[] = [
  // the whole ArrayBuffer
  bytes.buffer.slice(0, 4),
  // a DataView over part of a buffer
  new DataView(bytes.buffer.slice(0), 2, 3),
  // a Uint8Array view with an offset
  new Uint8Array(bytes.buffer.slice(0), 5, 2),
  // a typed array of wider elements: its bytes, not its element values
  new Uint16Array([0x0201, 0x0403]),
  new Uint8Array([9]),
];
for (const chunk of writes) {
  await writer.ready;
  await writer.write(chunk as BufferSource);
}
const datagrams = await received;
assertEquals(
  datagrams.map((d) => Array.from(d)),
  [[1, 2, 3, 4], [3, 4, 5], [6, 7], [1, 2, 3, 4], [9]],
);

// Anything that is not a BufferSource is a TypeError (which errors the stream).
try {
  await writer.write("string" as unknown as BufferSource);
  throw new Error("write did not reject");
} catch (e) {
  assert(e instanceof TypeError, "expected a TypeError, got " + e);
}
clearTimeout(watchdog);
client.close();
console.log("ok");
