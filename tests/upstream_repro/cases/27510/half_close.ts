// Adapted from denoland/deno#27510. The original used a fixed port 3000 and
// `deno run -A`; here we bind loopback port 0 and grant only --allow-net.
// Server half-closes its write side, then reads until EOF; client sends data
// and half-closes. If half-close is preserved, both print the data and "end".

function delay(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function main() {
  const listener = Deno.listen({ hostname: "127.0.0.1", port: 0 });
  const port = listener.addr.port;
  console.log("listening on", port);

  const serverDone = (async () => {
    for await (const conn of listener) {
      console.log("server: accepted");
      await conn.closeWrite();
      try {
        for await (const data of conn.readable) {
          console.log("server read:", Array.from(data));
        }
        console.log("server: end (EOF on readable)");
      } catch (e) {
        console.log("server error:", e.constructor.name, e.message);
      }
      conn.close();
      listener.close();
      return;
    }
  })();

  const clientDone = (async () => {
    const conn = await Deno.connect({ hostname: "127.0.0.1", port });
    console.log("client: connected");
    await delay(100);
    await conn.write(new Uint8Array([1, 2, 3]));
    console.log("client: wrote 1,2,3");
    await conn.closeWrite();
    try {
      for await (const data of conn.readable) {
        console.log("client read:", Array.from(data));
      }
      console.log("client: end (EOF on readable)");
    } catch (e) {
      console.log("client error:", e.constructor.name, e.message);
    }
    conn.close();
  })();

  await Promise.all([serverDone, clientDone]);
  console.log("done");
}

main().catch((e) => {
  console.log("top-level error:", e.constructor.name, e.message);
});
