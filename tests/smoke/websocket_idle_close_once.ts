/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// When the server's idle timeout closes a WebSocket while the peer's close frame is arriving, "close" fires
// once. The idle path writes its close frame and then reported the close itself, even when the event loop had
// already closed the socket on the peer's close frame: "close" fired a second time (1001, after an "error").
// The writer is kept busy so that both the close frame written by the idle path and the peer's close frame
// complete together: a raw client completes the upgrade, never answers the ping and does not read until
// it has sent its own close frame and the idle timeout has fired.
import { assertEquals } from "./assert.ts";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

const events: string[] = [];
const closed = Promise.withResolvers<void>();
const listening = Promise.withResolvers<number>();
const server = Deno.serve(
  {
    hostname: "127.0.0.1",
    port: 0,
    onListen: ({ port }) => listening.resolve(port),
  },
  (req) => {
    // Ping after 1 s, close after 2 s without a pong.
    const { socket, response } = Deno.upgradeWebSocket(req, { idleTimeout: 2 });
    socket.onopen = () => {
      // After the ping: the client does not read, so this write holds the writer past the idle close.
      setTimeout(() => socket.send(new Uint8Array(64 * 1024 * 1024)), 1300);
    };
    socket.onerror = () => events.push("error");
    socket.onclose = (e) => {
      events.push(`close ${e.code}`);
      closed.resolve();
    };
    return response;
  },
);

const conn = await Deno.connect({
  hostname: "127.0.0.1",
  port: await listening.promise,
});
await conn.write(
  encoder.encode(
    "GET / HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
      "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n",
  ),
);
// Read the response head only: a single read could take the ping too, which does not matter.
const head = new Uint8Array(1024);
const n = await conn.read(head);
assertEquals(
  decoder.decode(head.subarray(0, n!)).startsWith("HTTP/1.1 101"),
  true,
  "upgraded",
);

// A masked close frame with code 1000, sent while the server's writer is busy: the server's
// reply waits for the writer.
await delay(1600);
const mask = [0x11, 0x22, 0x33, 0x44];
await conn.write(
  new Uint8Array([0x88, 0x82, ...mask, 0x03 ^ mask[0], 0xe8 ^ mask[1]]),
);
// The idle timeout fires at 2 s and queues its close frame behind the reply; then let it all through.
await delay(1000);
const drained = (async () => {
  const buf = new Uint8Array(1024 * 1024);
  try {
    while ((await conn.read(buf)) !== null) {
      // discard
    }
  } catch {
    // the server may reset the connection
  }
})();
await closed.promise;
// A second "close" would follow in the same turn of the event loop or soon after.
await delay(500);
assertEquals(events, ["close 1000"]);
conn.close();
await drained;
await server.shutdown();
console.log("ok");
