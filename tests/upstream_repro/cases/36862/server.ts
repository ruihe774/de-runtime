// Raw TLS WebSocket server: handshake by hand, then read slowly.
const [portArg, certPath, keyPath] = Deno.args;
const port = Number(portArg);
const listener = Deno.listenTls({
  hostname: "127.0.0.1",
  port,
  cert: Deno.readTextFileSync(certPath),
  key: Deno.readTextFileSync(keyPath),
});
console.log(`server: listening on ${port}`);
const conn = await listener.accept();
const buf = new Uint8Array(1 << 16);
let request = "";
while (!request.includes("\r\n\r\n")) {
  const n = await conn.read(buf);
  if (n === null) throw new Error("connection closed during handshake");
  request += new TextDecoder().decode(buf.subarray(0, n));
}
const key = request.match(/Sec-WebSocket-Key: (\S+)/i)![1] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const digest = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(key));
const accept = btoa(String.fromCharCode(...new Uint8Array(digest)));
await conn.write(new TextEncoder().encode(
  `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
));
let received = 0;
let lastReport = 0;
const timer = setInterval(() => {
  console.log(`server: received ${received} bytes`);
}, 500);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const deadline = Date.now() + 18000;
while (Date.now() < deadline) {
  const n = await conn.read(buf.subarray(0, 16384)).catch(() => null);
  if (n === null) break;
  received += n;
  lastReport = Date.now();
  await sleep(1); // read slowly so the client's socket backs up
}
clearInterval(timer);
console.log(`server: final received ${received} bytes`);
try { conn.close(); } catch (_) { /* already closed */ }
