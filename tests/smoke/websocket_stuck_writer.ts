/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// A write the peer never reads must not keep the connection or the process alive once the socket is
// closed (#57). Each scenario runs as a child process; the peer is a raw TCP socket that never reads
// and is never closed, so a child that exits shows the pending write was aborted.
import { assert, assertEquals } from "./assert.ts";

const enc = new TextEncoder();
const dec = new TextDecoder();
const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const BIG = 64 * 1024 * 1024;
const UPGRADE =
  "GET / HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
  "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n";

const scenario = Deno.args[0];

if (scenario === undefined) {
  const names = [
    "server-close",
    "client-close",
    "idle-ping",
    "idle-close",
    "shutdown",
  ];
  const want: Record<string, string> = {
    "server-close": "close 1006",
    "client-close": "close 1006",
    "idle-ping": "close 1001",
    "idle-close": "close 1001",
    shutdown: "shutdown done",
  };
  await Promise.all(
    names.map(async (name) => {
      const out = await new Deno.Command(Deno.execPath(), {
        args: ["run", "-A", import.meta.filename!, name],
        stdout: "piped",
        stderr: "piped",
        signal: AbortSignal.timeout(25_000),
      }).output();
      const text = dec.decode(out.stdout) + dec.decode(out.stderr);
      assertEquals(out.code, 0, name + " exit code: " + text);
      assert(text.includes(want[name]), name + " output: " + text);
    }),
  );
  console.log("ok");
} else {
  await child(scenario);
}

async function child(scenario: string) {
  let server: Deno.HttpServer | undefined;
  const watch = (s: WebSocket) => {
    s.onclose = (e) => {
      console.log("close", e.code);
      // The listening server would keep the process alive by itself.
      if (scenario !== "shutdown") void server?.shutdown();
    };
  };

  async function serverSide(
    idleTimeout: number,
    onopen: (s: WebSocket) => void,
  ) {
    const listening = Promise.withResolvers<number>();
    server = Deno.serve(
      {
        hostname: "127.0.0.1",
        port: 0,
        onListen: ({ port }) => listening.resolve(port),
      },
      (req) => {
        const { socket, response } = Deno.upgradeWebSocket(req, {
          idleTimeout,
        });
        watch(socket);
        socket.onopen = () => onopen(socket);
        return response;
      },
    );
    const peer = await Deno.connect({
      hostname: "127.0.0.1",
      port: await listening.promise,
    });
    await peer.write(enc.encode(UPGRADE));
    await peer.read(new Uint8Array(256)); // the 101 head; the peer never reads again
  }

  function clientSide(onopen: (s: WebSocket) => void) {
    const listener = Deno.listen({ hostname: "127.0.0.1", port: 0 });
    (async () => {
      const conn = await listener.accept();
      const buf = new Uint8Array(4096);
      const n = await conn.read(buf);
      const key = dec
        .decode(buf.subarray(0, n!))
        .match(/sec-websocket-key: (.*)\r\n/i)![1]
        .trim();
      const digest = await crypto.subtle.digest(
        "SHA-1",
        enc.encode(key + GUID),
      );
      const accept = btoa(String.fromCharCode(...new Uint8Array(digest)));
      await conn.write(
        enc.encode(
          "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
            "Sec-WebSocket-Accept: " +
            accept +
            "\r\n\r\n",
        ),
      );
      listener.close();
    })();
    const ws = new WebSocket(
      "ws://127.0.0.1:" + (listener.addr as Deno.NetAddr).port,
    );
    watch(ws);
    ws.onopen = () => onopen(ws);
  }

  switch (scenario) {
    case "server-close":
      await serverSide(0, (s) => {
        s.send(new Uint8Array(BIG));
        s.close();
      });
      break;
    case "client-close":
      await clientSide((s) => {
        s.send(new Uint8Array(BIG));
        s.close();
      });
      break;
    case "idle-ping":
      await serverSide(2, (s) => s.send(new Uint8Array(BIG)));
      break;
    case "idle-close":
      await serverSide(2, (s) =>
        setTimeout(() => s.send(new Uint8Array(BIG)), 1300),
      );
      break;
    case "shutdown":
      await serverSide(0, (s) => {
        s.send(new Uint8Array(BIG));
        setTimeout(async () => {
          await server!.shutdown();
          console.log("shutdown done");
        }, 500);
      });
      break;
    default:
      throw new Error("unknown scenario " + scenario);
  }
}
