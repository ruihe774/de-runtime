// Issue 32349 (adapted): WebSocketStream close-handshake wedge. The WPT
// close.any.js tests flake/fail at file level because `closed` occasionally
// never settles. Original repro is a WPT run (unavailable here: no network/
// suite infra and the fork has no test runner); this drives the same
// WebSocketStream close() -> setTimeout(0) -> close-echo pull path against a
// local Deno.upgradeWebSocket echo server, with a hard per-iteration timeout.
const ITERATIONS = Number(Deno.args[0] ?? 40);
const CLOSE_TIMEOUT = 2000;

const server = Deno.serve(
  { port: 0, hostname: "127.0.0.1", onListen() {} },
  (req) => {
    const { socket, response } = Deno.upgradeWebSocket(req);
    socket.onmessage = (e) => socket.send(e.data);
    return response;
  },
);
const url = `ws://127.0.0.1:${server.addr.port}/`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function withTimeout(p, ms, label) {
  let t;
  const to = new Promise((_, rej) => {
    t = setTimeout(() => rej(new Error(`TIMEOUT ${ms}ms: ${label}`)), ms);
  });
  try {
    return await Promise.race([p, to]);
  } finally {
    clearTimeout(t);
  }
}

let ok = 0, bad = 0, wedged = 0;
const failures = [];

// WPT cases exercised: close code reflected back, no-argument close, and
// closing the writable side.
for (let i = 0; i < ITERATIONS; i++) {
  const mode = i % 3;
  try {
    const wss = new WebSocketStream(url);
    await withTimeout(wss.opened, CLOSE_TIMEOUT, "opened");
    if (mode === 0) {
      wss.close({ closeCode: 3456, reason: "pizza" });
      const r = await withTimeout(wss.closed, CLOSE_TIMEOUT, "closed/mode0");
      if (r.closeCode !== 3456 || r.reason !== "pizza") {
        throw new Error(`bad close info ${JSON.stringify(r)}`);
      }
    } else if (mode === 1) {
      wss.close();
      const r = await withTimeout(wss.closed, CLOSE_TIMEOUT, "closed/mode1");
      if (r.closeCode !== 1005 || r.reason !== "") {
        throw new Error(`bad close info ${JSON.stringify(r)}`);
      }
    } else {
      const { writable } = await wss.opened;
      await withTimeout(writable.getWriter().close(), CLOSE_TIMEOUT, "writer.close");
      const r = await withTimeout(wss.closed, CLOSE_TIMEOUT, "closed/mode2");
      if (r.closeCode !== 1005 || r.reason !== "") {
        throw new Error(`bad close info ${JSON.stringify(r)}`);
      }
    }
    ok++;
  } catch (e) {
    if (String(e && e.message).startsWith("TIMEOUT")) {
      wedged++;
      failures.push(`iteration ${i} mode ${mode}: ${e.message}`);
    } else {
      bad++;
      failures.push(`iteration ${i} mode ${mode}: ${e.name}: ${e.message}`);
    }
    await sleep(10);
  }
}
console.log(`SUMMARY: ok=${ok} bad=${bad} wedged=${wedged} iterations=${ITERATIONS}`);
for (const f of failures.slice(0, 10)) console.log("FAIL: " + f);
await server.shutdown();
if (bad || wedged) Deno.exit(1);
