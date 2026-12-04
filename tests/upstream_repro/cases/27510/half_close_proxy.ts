// Cleaner probe for denoland/deno#27510: the proxy pattern from the issue.
// The client half-closes its write side; the server reads the data and EOF on
// conn.readable, but must still be able to send a response on the same
// connection (half-open). Then the server half-closes, and the client reads
// the response to EOF.

function delay(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function main() {
  const listener = Deno.listen({ hostname: "127.0.0.1", port: 0 });
  const port = listener.addr.port;
  console.log("listening on", port);

  const serverDone = (async () => {
    let conn;
    for await (const c of listener) {
      conn = c;
      break;
    }
    console.log("server: accepted");
    const chunks = [];
    try {
      for await (const data of conn.readable) chunks.push(Array.from(data));
      console.log("server: read to EOF", JSON.stringify(chunks));
    } catch (e) {
      console.log("server read:", e.constructor.name, e.message);
    }
    // The client only shut down its write half; the server must still be
    // able to write its response on the same connection.
    try {
      await delay(50);
      const n = await conn.write(new Uint8Array([9, 9]));
      console.log("server: write after EOF ok, wrote", n);
      await conn.closeWrite();
    } catch (e) {
      console.log("server write after EOF:", e.constructor.name, e.message);
    }
    try {
      conn.close();
      console.log("server: close ok");
    } catch (e) {
      console.log("server close after EOF:", e.constructor.name, e.message);
    }
  })();

  const clientDone = (async () => {
    const conn = await Deno.connect({ hostname: "127.0.0.1", port });
    console.log("client: connected");
    await delay(100);
    await conn.write(new Uint8Array([1, 2, 3]));
    await conn.closeWrite();
    console.log("client: wrote and half-closed write");
    try {
      for await (const data of conn.readable) {
        console.log("client read:", Array.from(data));
      }
      console.log("client: read to EOF");
    } catch (e) {
      console.log("client read:", e.constructor.name, e.message);
    }
    try {
      conn.close();
      console.log("client: close ok");
    } catch (e) {
      console.log("client close after EOF:", e.constructor.name, e.message);
    }
  })();

  await Promise.all([serverDone, clientDone]);
  console.log("done");
}

main().catch((e) => {
  console.log("top-level error:", e.constructor.name, e.message);
  console.log(e.stack);
});
