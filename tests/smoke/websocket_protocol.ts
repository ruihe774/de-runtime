// deno-lint-ignore-file no-console
// RFC 6455 enforcement of the WebSocket implementation (libs/fastwebsockets),
// driven with raw sockets so the test controls every byte of every frame:
//  - the server (Deno.upgradeWebSocket) rejects unmasked client frames and
//    interleaved data messages, and accepts fragmented messages whose UTF-8
//    characters are split across fragments;
//  - the client (new WebSocket) rejects masked server frames and a handshake
//    response with a wrong Sec-WebSocket-Accept.
import { assert, assertEquals } from "./assert.ts";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const KEY = "dGhlIHNhbXBsZSBub25jZQ==";
const ACCEPT = "s3pPLMBiTxaQ9kYGzzhZRbK+xOo="; // RFC 6455 section 1.3

function frame(
  opcode: number,
  payload: Uint8Array,
  { fin = true, mask = true } = {},
): Uint8Array {
  assert(payload.length < 126);
  const head = [(fin ? 0x80 : 0) | opcode, (mask ? 0x80 : 0) | payload.length];
  if (!mask) return new Uint8Array([...head, ...payload]);
  const key = [1, 2, 3, 4];
  return new Uint8Array([
    ...head,
    ...key,
    ...payload.map((b, i) => b ^ key[i % 4]),
  ]);
}
const text = (s: string, o?: { fin?: boolean; mask?: boolean }) =>
  frame(1, encoder.encode(s), o);

async function readHead(conn: Deno.Conn): Promise<string> {
  let head = "";
  const buf = new Uint8Array(1024);
  while (!head.includes("\r\n\r\n")) {
    const n = await conn.read(buf);
    assert(n !== null, "connection closed during the handshake");
    head += decoder.decode(buf.subarray(0, n));
  }
  return head;
}

type Outcome = { messages: string[]; errored: boolean; code: number };

// Serves one WebSocket, sends `frames` from a raw client and reports what the
// server-side socket saw.
async function serverSees(frames: Uint8Array[]): Promise<Outcome> {
  const ac = new AbortController();
  const listening = Promise.withResolvers<{ port: number }>();
  const done = Promise.withResolvers<Outcome>();
  const out: Outcome = { messages: [], errored: false, code: 0 };
  const server = Deno.serve({
    handler: (req) => {
      const { socket, response } = Deno.upgradeWebSocket(req);
      socket.onmessage = (e) => out.messages.push(String(e.data));
      socket.onerror = () => (out.errored = true);
      socket.onclose = (e) => {
        out.code = e.code;
        done.resolve(out);
      };
      return response;
    },
    signal: ac.signal,
    hostname: "127.0.0.1",
    port: 0,
    onListen: (addr) => listening.resolve(addr),
  });
  const { port } = await listening.promise;
  const conn = await Deno.connect({ hostname: "127.0.0.1", port });
  await conn.write(
    encoder.encode(
      "GET / HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n" +
        `Sec-WebSocket-Key: ${KEY}\r\nSec-WebSocket-Version: 13\r\n\r\n`,
    ),
  );
  assert((await readHead(conn)).startsWith("HTTP/1.1 101"));
  for (const f of frames) await conn.write(f);
  // A valid client closes after its frames; a rejected one is closed by the
  // server, which ends the read.
  await conn.write(frame(8, new Uint8Array([0x03, 0xe8]))).catch(() => {});
  const result = await done.promise;
  conn.close();
  ac.abort();
  await server.finished;
  return result;
}

// Opens a client WebSocket against a raw server that answers the handshake
// with `accept` and then sends `frames`.
async function clientSees(
  accept: (key: string) => string | Promise<string>,
  frames: Uint8Array[],
): Promise<{ messages: string[]; opened: boolean; errored: boolean }> {
  const listener = Deno.listen({ hostname: "127.0.0.1", port: 0 });
  const { port } = listener.addr as Deno.NetAddr;
  const serving = (async () => {
    const conn = await listener.accept();
    const head = await readHead(conn);
    const key = /sec-websocket-key: *(\S+)/i.exec(head)![1];
    await conn.write(
      encoder.encode(
        "HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n" +
          `Sec-WebSocket-Accept: ${await accept(key)}\r\n\r\n`,
      ),
    );
    for (const f of frames) await conn.write(f);
    // Close from our side too: a client that accepted the frames waits for it.
    await conn
      .write(frame(8, new Uint8Array([0x03, 0xe8]), { mask: false }))
      .catch(() => {});
    // Keep the connection open until the client has closed or given up.
    await conn.read(new Uint8Array(64)).catch(() => {});
    conn.close();
  })();
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  const out = { messages: [] as string[], opened: false, errored: false };
  ws.onerror = () => (out.errored = true);
  ws.onopen = () => (out.opened = true);
  ws.onmessage = (e) => out.messages.push(String(e.data));
  await new Promise((resolve) => (ws.onclose = resolve));
  await serving;
  listener.close();
  return out;
}

async function acceptFor(key: string): Promise<string> {
  const data = encoder.encode(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11");
  const sha1 = new Uint8Array(await crypto.subtle.digest("SHA-1", data));
  return btoa(String.fromCharCode(...sha1));
}

// --- server side ---

let o = await serverSees([text("hello")]);
assertEquals(o.messages, ["hello"]);
assert(!o.errored, "a masked frame is accepted");

o = await serverSees([text("hello", { mask: false })]);
assertEquals(o.messages, []);
assert(o.errored, "an unmasked client frame is rejected");

// "€" (E2 82 AC) split across three fragments, with a ping in between.
const euro = [0xe2, 0x82, 0xac];
o = await serverSees([
  frame(1, new Uint8Array(euro.slice(0, 1)), { fin: false }),
  frame(9, new Uint8Array(0)),
  frame(0, new Uint8Array(euro.slice(1, 2)), { fin: false }),
  frame(0, new Uint8Array(euro.slice(2)), { fin: true }),
]);
assertEquals(o.messages, ["€"]);
assert(!o.errored, "a character split across fragments is accepted");

o = await serverSees([
  frame(1, encoder.encode("a"), { fin: false }),
  text("b"),
]);
assertEquals(o.messages, []);
assert(o.errored, "a data message inside a fragmented one is rejected");

o = await serverSees([
  frame(1, encoder.encode("a"), { fin: false }),
  frame(2, encoder.encode("b"), { fin: false }),
]);
assert(o.errored, "a new fragmented message inside one is rejected");

o = await serverSees([frame(0, encoder.encode("a"))]);
assert(o.errored, "a continuation frame without a message is rejected");

// A masked ping whose payload (126 bytes, extended length encoding) is over
// the 125-byte limit for control frames.
const bigPing = new Uint8Array([0x89, 0x80 | 126, 0, 126, 1, 2, 3, 4]);
o = await serverSees([new Uint8Array([...bigPing, ...new Uint8Array(126)])]);
assert(o.errored, "a control frame over 125 bytes is rejected");

// --- client side ---

let c = await clientSees(acceptFor, [text("hi", { mask: false })]);
assert(c.opened);
assertEquals(c.messages, ["hi"]);

c = await clientSees(acceptFor, [text("hi", { mask: true })]);
assertEquals(c.messages, []);
assert(c.errored, "a masked server frame is rejected");

c = await clientSees(() => "AAAAAAAAAAAAAAAAAAAAAAAAAAA=", []);
assert(!c.opened, "a wrong Sec-WebSocket-Accept fails the handshake");
assert(c.errored);

c = await clientSees(() => ACCEPT, []); // the RFC's key, not the client's
assert(!c.opened, "an Accept for another key fails the handshake");

// eslint-disable-next-line no-console -- the smoke test reports its result on stdout
console.log("ok");
