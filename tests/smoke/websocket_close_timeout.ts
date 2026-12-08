/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// close() must not wait forever for a peer that never answers the close frame: after the closing
// handshake timeout the socket becomes CLOSED and "close" fires once with 1006 and wasClean false
// (denoland/deno#27924, denoland/deno#37089), in both the client and the server role. The timer must
// not keep the process alive once the socket is closed.
import { assert, assertEquals } from "./assert.ts";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

// Client role: a raw TCP server completes the upgrade and then stays silent.
async function clientRole() {
  const listener = Deno.listen({ hostname: "127.0.0.1", port: 0 });
  const accepted = (async () => {
    const conn = await listener.accept();
    const buf = new Uint8Array(4096);
    const n = await conn.read(buf);
    const key = decoder
      .decode(buf.subarray(0, n!))
      .match(/sec-websocket-key: (.*)\r\n/i)![1]
      .trim();
    const digest = await crypto.subtle.digest(
      "SHA-1",
      encoder.encode(key + GUID),
    );
    const accept = btoa(String.fromCharCode(...new Uint8Array(digest)));
    await conn.write(
      encoder.encode(
        "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\n" +
          `Connection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
      ),
    );
    return conn;
  })();
  const ws = new WebSocket(
    `ws://127.0.0.1:${(listener.addr as Deno.NetAddr).port}`,
  );
  const closes: CloseEvent[] = [];
  ws.onopen = () => ws.close();
  await new Promise(
    (resolve) => (ws.onclose = (e) => (closes.push(e), resolve(null))),
  );
  assertEquals(closes.length, 1, "close fires once");
  assertEquals(closes[0].code, 1006, "client code");
  assertEquals(closes[0].wasClean, false, "client wasClean");
  assertEquals(ws.readyState, WebSocket.CLOSED);
  (await accepted).close();
  listener.close();
}

// Server role: a raw TCP client completes the upgrade and never answers the server's close frame.
async function serverRole() {
  const closed = Promise.withResolvers<CloseEvent>();
  const listening = Promise.withResolvers<number>();
  const server = Deno.serve(
    {
      hostname: "127.0.0.1",
      port: 0,
      onListen: ({ port }) => listening.resolve(port),
    },
    (req) => {
      const { socket, response } = Deno.upgradeWebSocket(req);
      socket.onopen = () => socket.close();
      socket.onclose = (e) => closed.resolve(e);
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
  const event = await closed.promise;
  conn.close();
  assertEquals(event.code, 1006, "server code");
  assertEquals(event.wasClean, false, "server wasClean");
  await server.shutdown();
}

const start = Date.now();
await Promise.all([clientRole(), serverRole()]);
assert(Date.now() - start < 30_000, "timed out too slowly");
console.log("ok");
