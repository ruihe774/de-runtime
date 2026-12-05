/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// The SNI acceptor must tolerate false-positive readiness (Tokio 1.54+) and
// fragmented ClientHello records. A rejected resolver must notify the client.
import { assert, assertEquals, assertRejects } from "./assert.ts";

const tls = new URL("../testdata/tls/", import.meta.url);
const cert = Deno.readTextFileSync(new URL("localhost.crt", tls));
const key = Deno.readTextFileSync(new URL("localhost.key", tls));
const caCert = Deno.readTextFileSync(new URL("RootCA.pem", tls));
const resolverSymbol = Symbol.for("unstableSniResolver");

async function writeAll(conn: Deno.Conn, bytes: Uint8Array) {
  while (bytes.length > 0) {
    const n = await conn.write(bytes);
    assert(n > 0, "write made no progress");
    bytes = bytes.subarray(n);
  }
}

async function relay(from: Deno.Conn, to: Deno.Conn, fragment = false) {
  const buf = new Uint8Array(65536);
  for (;;) {
    const n = await from.read(buf);
    if (n === null) return;
    if (fragment) {
      await writeAll(to, buf.subarray(0, 1));
      await new Promise((resolve) => setTimeout(resolve, 50));
      await writeAll(to, buf.subarray(1, n));
      fragment = false;
    } else {
      await writeAll(to, buf.subarray(0, n));
    }
  }
}

async function checkHandshake(fragment: boolean, reject: boolean) {
  const requests: string[] = [];
  const listener = Deno.listenTls({
    hostname: "127.0.0.1",
    port: 0,
    [resolverSymbol]: (sni: string) => {
      requests.push(sni);
      if (reject) throw new Error("certificate lookup failed");
      return { cert, key };
    },
  });
  const proxy = Deno.listen({ hostname: "127.0.0.1", port: 0 });
  const connections: Deno.Conn[] = [];
  const tasks: Promise<unknown>[] = [];
  let timeout: number | undefined;
  try {
    const run = async () => {
      const tcp = await Deno.connect({
        hostname: "127.0.0.1",
        port: proxy.addr.port,
      });
      connections.push(tcp);
      const inbound = await proxy.accept();
      connections.push(inbound);
      const backend = await Deno.connect({
        hostname: "127.0.0.1",
        port: listener.addr.port,
      });
      connections.push(backend);
      const server = await listener.accept();
      connections.push(server);
      // Start the acceptor before the client sends anything: accepted sockets
      // initially report readable in Tokio 1.54, even with no queued bytes.
      const serverHandshake = server.handshake();
      tasks.push(serverHandshake);
      serverHandshake.catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, 50));
      const client = await Deno.startTls(tcp, {
        hostname: "localhost",
        caCerts: [caCert],
      });
      connections.push(client);
      // Attach rejection handlers immediately; cleanup closes these sockets.
      tasks.push(
        Promise.allSettled([
          relay(inbound, backend, fragment),
          relay(backend, inbound),
        ]),
      );
      // Client-first awaits reproduce the upstream test's hang on an acceptor
      // error: the server keeps the TCP socket open without completing TLS.
      if (reject) {
        await assertRejects(() => client.handshake());
        await assertRejects(() => serverHandshake);
      } else {
        await client.handshake();
        await serverHandshake;
        const data = new TextEncoder().encode("hello");
        await writeAll(client, data);
        const received = new Uint8Array(data.length);
        let offset = 0;
        while (offset < received.length) {
          const n = await server.read(received.subarray(offset));
          assert(n !== null, "unexpected EOF");
          offset += n;
        }
        assertEquals([...received], [...data]);
      }
      assertEquals(requests, ["localhost"]);
    };
    const running = run();
    tasks.push(running);
    await Promise.race([
      running,
      new Promise<never>((_, rejectTimeout) => {
        timeout = setTimeout(() => {
          rejectTimeout(
            new Error(
              `SNI handshake timed out (fragment=${fragment}, reject=${reject})`,
            ),
          );
        }, 10000);
      }),
    ]);
  } finally {
    clearTimeout(timeout);
    listener.close();
    proxy.close();
    for (const conn of connections) {
      try {
        conn.close();
      } catch {
        // startTls consumes the original TCP resource.
      }
    }
    await Promise.allSettled(tasks);
  }
}

for (const fragment of [false, true]) {
  for (const reject of [false, true]) {
    await checkHandshake(fragment, reject);
  }
}
console.log("ok");
