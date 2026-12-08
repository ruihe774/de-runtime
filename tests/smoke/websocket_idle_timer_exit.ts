/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// The server-side idle timer (`idleTimeout` of Deno.upgradeWebSocket, 30 s by default, armed for half of it)
// is cancelled whenever the socket becomes CLOSED, not only on a close frame: a socket closed by the closing
// handshake timeout or by a protocol error must not hold the process for up to 15 s. The scenarios run in a
// child process whose exit time the parent measures.
import { assert, assertEquals } from "./assert.ts";

const encoder = new TextEncoder();
const UPGRADE =
  "GET / HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
  "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n";

async function child() {
  const listening = Promise.withResolvers<number>();
  const closes: Promise<CloseEvent>[] = [];
  const server = Deno.serve(
    {
      hostname: "127.0.0.1",
      port: 0,
      onListen: ({ port }) => listening.resolve(port),
    },
    (req) => {
      const { socket, response } = Deno.upgradeWebSocket(req);
      const closed = Promise.withResolvers<CloseEvent>();
      closes.push(closed.promise);
      // The handshake-timeout scenario closes; the error scenario waits for the client's bad frame.
      if (new URL(req.url).pathname === "/close") {
        socket.onopen = () => socket.close();
      }
      socket.onerror = () => {};
      socket.onclose = (e) => closed.resolve(e);
      return response;
    },
  );
  const port = await listening.promise;
  const connect = async (path: string) => {
    const conn = await Deno.connect({ hostname: "127.0.0.1", port });
    await conn.write(encoder.encode(UPGRADE.replace("GET / ", `GET ${path} `)));
    await conn.read(new Uint8Array(1024));
    return conn;
  };
  // Closing handshake timeout: the client never answers the close frame.
  const silent = await connect("/close");
  // Protocol error: an unmasked text frame from a client.
  const bad = await connect("/error");
  await bad.write(new Uint8Array([0x81, 0x02, 0x68, 0x69]));
  const [timedOut, errored] = await Promise.all(closes);
  assertEquals(timedOut.code, 1006, "handshake timeout code");
  assertEquals(errored.wasClean, false, "error close");
  silent.close();
  bad.close();
  await server.shutdown();
  console.log("child ok");
}

if (Deno.args[0] === "child") {
  await child();
} else {
  const start = Date.now();
  const out = await new Deno.Command(Deno.execPath(), {
    args: ["run", "-A", import.meta.filename!, "child"],
    stdout: "piped",
    stderr: "inherit",
  }).output();
  const elapsed = Date.now() - start;
  assert(out.success, "child failed");
  assertEquals(new TextDecoder().decode(out.stdout).trim(), "child ok");
  // About 5 s (the closing handshake timeout); a leftover idle timer holds the child until 15 s.
  assert(elapsed < 10_000, `child exited after ${elapsed} ms`);
  console.log("ok");
}
