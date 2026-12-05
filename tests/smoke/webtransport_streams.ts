/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// WebTransport streams: close() sends a FIN (the peer reads EOF), abort() sends
// RESET_STREAM with the mapped WebTransport error code, and finished streams
// release their resources (more than 100 streams on one session).
import { assert, assertEquals } from "./assert.ts";

// A missing FIN or RESET leaves a read pending forever: fail instead of
// stalling the suite.
const watchdog = setTimeout(() => {
  console.error("timed out: a stream was never finished or reset");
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

const ABORTED = 121;
let abortPrefixReceived: () => void;
const abortPrefix = new Promise<void>((r) => (abortPrefixReceived = r));
let abortErrorReceived: (error: unknown) => void;
const abortError = new Promise<unknown>((r) => (abortErrorReceived = r));

(async () => {
  let index = 0;
  const retained = [];
  for await (const incoming of listener) {
    const wt = await Deno.upgradeWebTransport(await incoming.accept());
    await wt.ready;
    for await (const bidi of wt.incomingBidirectionalStreams) {
      retained.push(bidi);
      if (index++ === ABORTED) {
        const reader = bidi.readable.getReader();
        assertEquals(
          (await reader.read()).value,
          new Uint8Array([0x11, 0x22, 0x33]),
        );
        abortPrefixReceived();
        try {
          await reader.read();
          abortErrorReceived(new Error("read did not fail"));
        } catch (error) {
          abortErrorReceived(error);
        }
      } else {
        bidi.readable.pipeTo(bidi.writable).catch(() => {});
      }
    }
  }
})();

const client = new WebTransport(
  "https://localhost:" + server.addr.port + "/path",
  { serverCertificateHashes: [{ algorithm: "sha-256", value: certHash }] },
);
await client.ready;

// close() finishes the stream: the echo ends with EOF.
const retained = [];
for (let i = 0; i < ABORTED - 1; i++) {
  const stream = await client.createBidirectionalStream();
  retained.push(stream);
  const payload = new Uint8Array([i & 0xff, 0xa5, 0x5a, i >> 8]);
  const writer = stream.writable.getWriter();
  await writer.write(payload);
  await writer.close();
  const reader = stream.readable.getReader();
  assertEquals(await reader.read(), { value: payload, done: false });
  assertEquals(await reader.read(), { value: undefined, done: true });
  reader.releaseLock();
}

// One more echo stream (index ABORTED - 1), then the aborted one.
{
  const stream = await client.createBidirectionalStream();
  retained.push(stream);
  const writer = stream.writable.getWriter();
  await writer.write(new Uint8Array([1]));
  await writer.close();
  // Collecting the whole body in one go (the resource fast path) also
  // releases the stream's resources.
  const body = new Uint8Array(
    await new Response(stream.readable).arrayBuffer(),
  );
  assertEquals(Array.from(body), [1]);
}

// abort() resets the stream with the mapped WebTransport error code.
{
  const stream = await client.createBidirectionalStream();
  retained.push(stream);
  const writer = stream.writable.getWriter();
  await writer.write(new Uint8Array([0x11, 0x22, 0x33]));
  await abortPrefix;
  await writer.abort(
    new WebTransportError("reset", { source: "stream", streamErrorCode: 7 }),
  );
  const error = await abortError;
  assert(error instanceof Error);
  assertEquals(error.message, "stream reset by peer: error 91141958510818");
}

clearTimeout(watchdog);
console.log("ok");
Deno.exit(0);
