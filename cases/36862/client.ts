// WebSocket client: one big binary message, report bufferedAmount, then send
// one more message 3 s after bufferedAmount reaches 0.
const [url, mbArg] = Deno.args;
const bytes = Number(mbArg) * 1024 * 1024;
const ws = new WebSocket(url);
ws.onerror = (e) => { console.error("client: ws error", e); Deno.exit(2); };
ws.onopen = () => {
  console.log(`client: sending ${bytes} bytes as one binary message`);
  ws.send(new Uint8Array(bytes));
  let zeroAt: number | null = null;
  const timer = setInterval(() => {
    const b = ws.bufferedAmount;
    console.log(`client: bufferedAmount=${b}`);
    if (b > 0 || zeroAt !== null) return;
    zeroAt = Date.now();
    clearInterval(timer);
    setTimeout(() => {
      console.log("client: sending one more message");
      ws.send("x");
    }, 3000);
    setTimeout(() => Deno.exit(0), 5000);
  }, 500);
};
