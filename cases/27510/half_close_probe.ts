// Probe for denoland/deno#27510: does EOF on conn.readable tear down the
// whole duplex connection? After the peer half-closes (EOF on readable), this
// still tries to write on the same connection and then close it. In a
// correct half-open model those operations remain valid.

function delay(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function report(label, fn) {
  return Promise.resolve()
    .then(fn)
    .then((v) => console.log(`${label}: ok`, v ?? ""))
    .catch((e) => console.log(`${label}: ${e.constructor.name}: ${e.message}`));
}

async function main() {
  const listener = Deno.listen({ hostname: "127.0.0.1", port: 0 });
  const port = listener.addr.port;
  console.log("listening on", port);

  const serverDone = (async () => {
    for await (const conn of listener) {
      console.log("server: accepted");
      await conn.closeWrite();
      const chunks = [];
      try {
        for await (const data of conn.readable) chunks.push(Array.from(data));
        console.log("server: read to EOF", JSON.stringify(chunks));
      } catch (e) {
        console.log("server read:", e.constructor.name, e.message);
      }
      // The server half-closed only its write side; it should still be
      // possible to close the socket cleanly. (It already read to EOF.)
      await report("server close after EOF", () => conn.close());
      listener.close();
      return;
    }
  })();

  const clientDone = (async () => {
    const conn = await Deno.connect({ hostname: "127.0.0.1", port });
    console.log("client: connected");
    await delay(100);
    await conn.write(new Uint8Array([1, 2, 3]));
    await conn.closeWrite();
    try {
      for await (const data of conn.readable) {
        console.log("client read:", Array.from(data));
      }
      console.log("client: read to EOF");
    } catch (e) {
      console.log("client read:", e.constructor.name, e.message);
    }
    // The write half was shut down by us, so writing should fail with
    // BrokenPipe/closed, but the resource should still exist to be closed.
    await report("client write after EOF", () => conn.write(new Uint8Array([4])));
    await report("client close after EOF", () => conn.close());
  })();

  await Promise.all([serverDone, clientDone]);
  console.log("done");
}

main().catch((e) => {
  console.log("top-level error:", e.constructor.name, e.message);
  console.log(e.stack);
});
