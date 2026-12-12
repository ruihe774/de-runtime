// Client for the paused-peer experiment: report bufferedAmount often, then send
// one small follow-up 4 s after it reaches 0 (the issue's releasing message).
const [url, sizeArg] = Deno.args;
const size = Math.round(Number(sizeArg) * 1024 * 1024);
const t0 = performance.now();
const ms = () => Math.round(performance.now() - t0);
const ws = new WebSocket(url);
ws.onerror = (e) => { console.error(`client: t=${ms()}ms error`, (e as any).message); Deno.exit(2); };
ws.onopen = () => {
  console.log(`client: t=${ms()}ms sending ${size} bytes`);
  ws.send(new Uint8Array(size));
  let zero = false;
  const timer = setInterval(() => {
    if (zero) return;
    const b = ws.bufferedAmount;
    console.log(`client: t=${ms()}ms bufferedAmount=${b}`);
    if (b !== 0) return;
    zero = true;
    clearInterval(timer);
    console.log(`client: t=${ms()}ms ZERO`);
    setTimeout(() => { console.log(`client: t=${ms()}ms sending one more message`); ws.send("x"); }, 4000);
    setTimeout(() => Deno.exit(0), 6000);
  }, 100);
};
