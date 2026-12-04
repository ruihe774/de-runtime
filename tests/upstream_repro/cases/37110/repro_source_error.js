// Adapted from the #37110 comment: the response body's source errors.
const server = Deno.serve(
  { port: 0, hostname: "127.0.0.1", onListen() {} },
  (_req, info) => {
    info.completed.then(
      () => console.log("completed: resolved"),
      (e) => console.log("completed: rejected", e.name),
    );
    let n = 0;
    return new Response(
      new ReadableStream({
        pull(c) {
          n++;
          if (n <= 2) c.enqueue(new TextEncoder().encode(`chunk ${n}\n`));
          else c.error(new Error("source failed"));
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
const buf = new Uint8Array(4096);
while ((await conn.read(buf).catch(() => null)) !== null) { /* drain */ }
await new Promise((r) => setTimeout(r, 500));
console.log("END");
await server.shutdown();
Deno.exit(0);
