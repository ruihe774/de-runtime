// Control: same TCP line echo without web streams (raw conn.read/conn.write).
const enc = new TextEncoder();
const dec = new TextDecoder();
const listener = Deno.listen({ hostname: "127.0.0.1", port: 0 });
console.log("READY " + (listener.addr as Deno.NetAddr).port);

async function handle(conn: Deno.Conn) {
  const buf = new Uint8Array(4096);
  let pending = "";
  try {
    while (true) {
      const n = await conn.read(buf);
      if (n === null) break;
      pending += dec.decode(buf.subarray(0, n), { stream: true });
      let idx: number;
      while ((idx = pending.indexOf("\n")) >= 0) {
        const line = pending.slice(0, idx);
        pending = pending.slice(idx + 1);
        await conn.write(enc.encode(line + "\n"));
      }
    }
  } catch {
    // connection closed
  } finally {
    try { conn.close(); } catch { /* already closed */ }
  }
}

for await (const conn of listener) {
  handle(conn);
}
