// Adapted from denoland/deno#37110: client disconnects mid-stream, original
// repro runs server and client in one process; use an ephemeral port.
const server = Deno.serve(
  { port: 0, hostname: "127.0.0.1", onListen() {} },
  (_req, info) => {
    info.completed.then(
      () => console.log("completed: resolved"),
      (e) => console.log("completed: rejected", e.name),
    );
    return new Response(
      new ReadableStream({
        start(c) {
          c.enqueue(new TextEncoder().encode("first chunk\n"));
        },
        cancel(reason) {
          console.log("body cancelled:", String(reason));
        },
      }),
    );
  },
);
const port = server.addr.port;
console.log("listening on", port);

const conn = await Deno.connect({ port, hostname: "127.0.0.1" });
await conn.write(
  new TextEncoder().encode("GET / HTTP/1.1\r\nHost: localhost\r\n\r\n"),
);
const buf = new Uint8Array(1024);
const n = await conn.read(buf);
console.log("client read bytes:", n);
conn.close();
await new Promise((r) => setTimeout(r, 500));
console.log("END");
await server.shutdown();
Deno.exit(0);
