// denoland/deno#37050 adapted to the fork: the repro's node:net raw client is
// replaced with a Deno.connect raw TCP client. Both cases use loopback only.
//
// Case 1: response with an unread (not prebuffered) request body -> Deno adds
//         its own `connection: close` even though the app already sent one.
// Case 2: response with a small prebuffered request body -> the app's
//         `connection: close` is sent once but not honoured: the server keeps
//         the connection and answers a second request.

const server = Deno.serve({
  hostname: "127.0.0.1",
  port: 0,
  onListen() {},
}, (_req: Request): Response => {
  return new Response("too large", {
    status: 413,
    headers: { connection: "close" },
  });
});
const port = (server.addr as Deno.NetAddr).port;
console.log(`listening on 127.0.0.1:${port}`);

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error("client timeout")), ms)
    ),
  ]);
}

async function readHead(
  conn: Deno.Conn,
  timeoutMs: number,
): Promise<{ head: string; rest: string; closed: boolean }> {
  let raw = "";
  const buf = new Uint8Array(16384);
  while (true) {
    if (raw.includes("\r\n\r\n")) break;
    const n = await withTimeout(conn.read(buf), timeoutMs);
    if (n === null) return { head: raw, rest: "", closed: true };
    raw += new TextDecoder("latin1").decode(buf.subarray(0, n));
  }
  const idx = raw.indexOf("\r\n\r\n");
  return { head: raw.slice(0, idx), rest: raw.slice(idx + 4), closed: false };
}

function headerValues(head: string, name: string): string[] {
  const values: string[] = [];
  for (const line of head.split("\r\n").slice(1)) {
    const i = line.indexOf(":");
    if (i === -1) continue;
    if (line.slice(0, i).trim().toLowerCase() === name) {
      values.push(line.slice(i + 1).trim());
    }
  }
  return values;
}

async function caseUnreadBody() {
  const conn = await Deno.connect({ hostname: "127.0.0.1", port });
  const head =
    `POST /untouched HTTP/1.1\r\nHost: x\r\nContent-Length: 67108864\r\n\r\n`;
  await conn.write(new TextEncoder().encode(head));
  // Send only 64 KiB of the declared 64 MiB: the body cannot be prebuffered.
  await conn.write(new Uint8Array(64 * 1024).fill(0x61));
  const res = await readHead(conn, 3000);
  const status = res.head.split("\r\n")[0];
  const connHeaders = headerValues(res.head, "connection");
  console.log(`CASE1 status=${JSON.stringify(status)}`);
  console.log(`CASE1 connection=${JSON.stringify(connHeaders)}`);
  try {
    conn.close();
  } catch { /* already closed */ }
}

async function caseAppCloseIgnored() {
  const conn = await Deno.connect({ hostname: "127.0.0.1", port });
  const body = "a".repeat(100);
  await conn.write(new TextEncoder().encode(
    `POST / HTTP/1.1\r\nHost: x\r\nContent-Length: 100\r\n\r\n${body}`,
  ));
  const res = await readHead(conn, 3000);
  const status = res.head.split("\r\n")[0];
  const connHeaders = headerValues(res.head, "connection");
  console.log(`CASE2 status=${JSON.stringify(status)}`);
  console.log(`CASE2 connection=${JSON.stringify(connHeaders)}`);
  let second: string;
  try {
    await conn.write(
      new TextEncoder().encode("GET /health HTTP/1.1\r\nHost: x\r\n\r\n"),
    );
    const next = await readHead(conn, 2000);
    second = next.closed
      ? "closed"
      : `open: ${next.head.split("\r\n")[0]}`;
  } catch (e) {
    second = `error/closed: ${(e as Error).message}`;
  }
  console.log(`CASE2 next request on same connection: ${second}`);
  try {
    conn.close();
  } catch { /* already closed */ }
}

await caseUnreadBody();
await caseAppCloseIgnored();
await server.shutdown();
