// Issue 32349 diagnostic: same concurrent WebSocketStream close load, but the
// echo server records the close frames it observes. This distinguishes a
// client-side close-handshake race from the server dropping connections.
const BATCHES = Number(Deno.args[0] ?? 10);
const PER_BATCH = Number(Deno.args[1] ?? 20);
const CLOSE_TIMEOUT = 3000;
const serverSeen = { clean: 0, other: [] };
const server = Deno.serve(
  { port: 0, hostname: "127.0.0.1", onListen() {} },
  (req) => {
    const { socket, response } = Deno.upgradeWebSocket(req);
    socket.onmessage = (e) => socket.send(e.data);
    socket.onclose = (e) => {
      if (e.wasClean && e.code >= 4000) serverSeen.clean++;
      else serverSeen.other.push(`${e.code}/${e.wasClean}`);
    };
    return response;
  },
);
const url = `ws://127.0.0.1:${server.addr.port}/`;
function timeout(ms, label) {
  let t;
  const p = new Promise((_, rej) => { t = setTimeout(() => rej(new Error(`TIMEOUT ${label}`)), ms); });
  return { p, cancel: () => clearTimeout(t) };
}
async function timed(p, ms, label) {
  const t = timeout(ms, label);
  try { return await Promise.race([p, t.p]); } finally { t.cancel(); }
}
let ok = 0, bad = 0;
for (let b = 0; b < BATCHES; b++) {
  const streams = [];
  for (let i = 0; i < PER_BATCH; i++) streams.push(new WebSocketStream(url));
  await timed(Promise.all(streams.map((s) => s.opened)), CLOSE_TIMEOUT, `opened ${b}`);
  for (const s of streams) s.close({ closeCode: 4000 + (b % 100), reason: "x" });
  const results = await timed(
    Promise.allSettled(streams.map((s) => s.closed)), CLOSE_TIMEOUT, `closed ${b}`,
  );
  const rejected = results.filter((r) => r.status === "rejected");
  if (rejected.length) {
    bad += rejected.length;
    console.log(`batch ${b}: ${rejected.length}/${PER_BATCH} rejected; ` +
      `first=${rejected[0].reason?.constructor?.name} code=${rejected[0].reason?.closeCode} msg=${rejected[0].reason?.message}`);
  } else ok += PER_BATCH;
}
await new Promise((r) => setTimeout(r, 200)); // let server onclose handlers run
console.log(`SUMMARY: ok=${ok} bad=${bad}`);
console.log(`SERVER: clean4000=${serverSeen.clean} other=${JSON.stringify(serverSeen.other.slice(0, 5))} otherCount=${serverSeen.other.length}`);
await server.shutdown();
