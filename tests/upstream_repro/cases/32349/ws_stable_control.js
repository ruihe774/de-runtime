// Control for issue 32349: same concurrent-close load against the same local
// echo server, but using the stable WebSocket API instead of WebSocketStream.
// If stable WebSocket closes cleanly where WebSocketStream rejects, the fault
// is specific to the WebSocketStream close path.
const BATCHES = Number(Deno.args[0] ?? 10);
const PER_BATCH = Number(Deno.args[1] ?? 20);
const server = Deno.serve(
  { port: 0, hostname: "127.0.0.1", onListen() {} },
  (req) => {
    const { socket, response } = Deno.upgradeWebSocket(req);
    socket.onmessage = (e) => socket.send(e.data);
    return response;
  },
);
const url = `ws://127.0.0.1:${server.addr.port}/`;
let ok = 0, unclean = 0, errored = 0;
for (let b = 0; b < BATCHES; b++) {
  const results = await Promise.all(
    Array.from({ length: PER_BATCH }, () =>
      new Promise((resolve) => {
        const ws = new WebSocket(url);
        ws.onopen = () => ws.close(4000 + (b % 100), "x");
        ws.onclose = (e) => resolve({ clean: e.wasClean, code: e.code });
        ws.onerror = () => resolve({ clean: false, code: -1 });
      })),
  );
  for (const r of results) {
    if (r.clean) ok++;
    else { unclean++; if (r.code === -1) errored++; }
  }
}
console.log(`CONTROL WebSocket: clean=${ok} unclean=${unclean} onerror=${errored} closes=${BATCHES * PER_BATCH}`);
await server.shutdown();
if (unclean) Deno.exit(1);
