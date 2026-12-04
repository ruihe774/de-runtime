// Issue 37210: Deno.serve's raw HTTP/1.1 path reads a chunked request body
// ahead of a slow handler without bound. Adapted from the original repro
// (node: compat is removed in this fork): two de-runtime processes, this same
// script as `server` and `client`, on loopback only.
// Usage: repro.js server <port> [readRateMiBps] [totalMiB]
//        repro.js client <port> [totalMiB]
const role = Deno.args[0];
const port = Number(Deno.args[1]);
const TOTAL = Number(Deno.args[role === "server" ? 3 : 2] ?? 32) * 2 ** 20;
const CHUNK = 64 * 1024;

if (role === "server") {
  const READ_RATE = Number(Deno.args[2] ?? 4) * 2 ** 20; // bytes/sec
  let read = 0;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const server = Deno.serve(
    { port, hostname: "127.0.0.1", onListen(addr) { console.log("LISTENING", addr.port); } },
    async (req) => {
      if (req.method === "GET") return Response.json({ read });
      const reader = req.body.getReader();
      const start = performance.now();
      for (;;) {
        const r = await reader.read();
        if (r.done) break;
        read += r.value.byteLength;
        const ahead = (read / READ_RATE) * 1000 - (performance.now() - start);
        if (ahead > 0) await sleep(ahead);
      }
      console.log("server: fully read", read, "of", TOTAL);
      return new Response("ok");
    },
  );
  // Safety: never outlive the run window.
  setTimeout(() => {
    server.shutdown();
    Deno.exit(0);
  }, 40000);
} else {
  const chunk = crypto.getRandomValues(new Uint8Array(CHUNK));
  let pulled = 0;
  let maxLead = 0;
  let done = false;
  const body = new ReadableStream(
    {
      pull(c) {
        if (pulled >= TOTAL) return c.close();
        c.enqueue(chunk.slice());
        pulled += chunk.length;
      },
    },
    { highWaterMark: 0 },
  );
  const upload = fetch(`http://127.0.0.1:${port}/`, { method: "POST", body })
    .then((r) => r.text())
    .finally(() => {
      done = true;
    });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const t0 = performance.now();
  while (!done) {
    await sleep(200);
    const { read } = await (await fetch(`http://127.0.0.1:${port}/`)).json();
    maxLead = Math.max(maxLead, pulled - read);
  }
  await upload;
  console.log(
    `RESULT total=${TOTAL} pulled=${pulled} maxLead=${maxLead} ` +
      `(${(maxLead / 2 ** 20).toFixed(1)} MiB) elapsed=${Math.round(performance.now() - t0)}ms`,
  );
  Deno.exit(0);
}
