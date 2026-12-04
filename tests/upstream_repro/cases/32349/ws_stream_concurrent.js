// Issue 32349 (adapted), concurrent variant: create many WebSocketStreams,
// then close them all in the same turn to put pressure on the
// op_ws_close -> setTimeout(0) -> close-echo pull ordering, and require every
// `closed` promise to settle within the timeout. A wedge shows as a timeout.
const BATCHES = Number(Deno.args[0] ?? 20);
const PER_BATCH = Number(Deno.args[1] ?? 20);
const CLOSE_TIMEOUT = 3000;

const server = Deno.serve(
  { port: 0, hostname: "127.0.0.1", onListen() {} },
  (req) => {
    const { socket, response } = Deno.upgradeWebSocket(req);
    socket.onmessage = (e) => socket.send(e.data);
    return response;
  },
);
const url = `ws://127.0.0.1:${server.addr.port}/`;

function timeout(ms, label) {
  let t;
  const p = new Promise((_, rej) => {
    t = setTimeout(() => rej(new Error(`TIMEOUT: ${label}`)), ms);
  });
  return { p, cancel: () => clearTimeout(t) };
}
async function timed(p, ms, label) {
  const t = timeout(ms, label);
  try { return await Promise.race([p, t.p]); } finally { t.cancel(); }
}

let ok = 0, bad = 0, wedged = 0;
for (let b = 0; b < BATCHES; b++) {
  const streams = [];
  try {
    for (let i = 0; i < PER_BATCH; i++) streams.push(new WebSocketStream(url));
    await timed(Promise.all(streams.map((s) => s.opened)), CLOSE_TIMEOUT, `opened batch ${b}`);
    // Close every stream in the same turn.
    for (const s of streams) s.close({ closeCode: 4000 + (b % 100), reason: "x" });
    const results = await timed(
      Promise.allSettled(streams.map((s) => s.closed)),
      CLOSE_TIMEOUT,
      `closed batch ${b}`,
    );
    const rejected = results.filter((r) => r.status === "rejected").length;
    if (rejected) {
      bad += rejected;
      console.log(`batch ${b}: ${rejected}/${PER_BATCH} closed promises rejected`);
      for (const r of results.filter((r) => r.status === "rejected").slice(0, 3)) {
        const e = r.reason;
        console.log(
          `  rejection: ${e?.constructor?.name} closeCode=${e?.closeCode} message=${e?.message}`,
        );
      }
    } else {
      ok += PER_BATCH;
    }
  } catch (e) {
    if (String(e && e.message).startsWith("TIMEOUT")) {
      wedged += PER_BATCH;
      console.log(`batch ${b}: WEDGE - ${e.message}`);
    } else {
      bad += PER_BATCH;
      console.log(`batch ${b}: error ${e.name}: ${e.message}`);
    }
  }
}
console.log(`SUMMARY: ok=${ok} bad=${bad} wedged=${wedged} closes=${BATCHES * PER_BATCH}`);
await server.shutdown();
if (bad || wedged) Deno.exit(1);
