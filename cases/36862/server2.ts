// Raw TLS WebSocket server with timestamps; reads slowly and continuously.
const [portArg, certPath, keyPath] = Deno.args;
const port = Number(portArg);
const t0 = performance.now();
const ms = () => Math.round(performance.now() - t0);
const listener = Deno.listenTls({
  hostname: "127.0.0.1", port,
  cert: Deno.readTextFileSync(certPath), key: Deno.readTextFileSync(keyPath),
});
console.log(`server: listening t=${ms()}ms`);
const conn = await listener.accept();
const buf = new Uint8Array(1 << 16);
let request = "";
while (!request.includes("\r\n\r\n")) {
  const n = await conn.read(buf);
  if (n === null) throw new Error("closed during handshake");
  request += new TextDecoder().decode(buf.subarray(0, n));
}
const key = request.match(/Sec-WebSocket-Key: (\S+)/i)![1] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const digest = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(key));
const accept = btoa(String.fromCharCode(...new Uint8Array(digest)));
await conn.write(new TextEncoder().encode(
  `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
));
console.log(`server: handshake done t=${ms()}ms`);
let received = 0;
const timer = setInterval(() => console.log(`server: t=${ms()}ms received ${received}`), 500);
const sleep = (x: number) => new Promise((r) => setTimeout(r, x));
const deadline = Date.now() + 20000;
while (Date.now() < deadline) {
  const n = await conn.read(buf.subarray(0, 16384)).catch(() => null);
  if (n === null) break;
  received += n;
  await sleep(1);
}
clearInterval(timer);
console.log(`server: final t=${ms()}ms received ${received}`);
try { conn.close(); } catch (_) { /* closed */ }
