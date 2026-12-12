// Issue 16523 retained surface: TCP line echo through web streams.
// std's TextLineStream is not available without network, so this is a minimal
// equivalent built on TransformStream + TextDecoderStream.
class TextLineStream extends TransformStream<string, string> {
  constructor() {
    let buf = "";
    super({
      transform(chunk, controller) {
        buf += chunk;
        const lines = buf.split("\n");
        buf = lines.pop()!;
        for (const line of lines) controller.enqueue(line);
      },
      flush(controller) {
        if (buf.length > 0) controller.enqueue(buf);
      },
    });
  }
}

const enc = new TextEncoder();
const listener = Deno.listen({ hostname: "127.0.0.1", port: 0 });
console.log("READY " + (listener.addr as Deno.NetAddr).port);

async function handle(conn: Deno.Conn) {
  const read = conn.readable
    .pipeThrough(new TextDecoderStream())
    .pipeThrough(new TextLineStream());
  try {
    for await (const line of read) {
      await conn.write(enc.encode(line + "\n"));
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
