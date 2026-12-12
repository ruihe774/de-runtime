const C = Number(Deno.args[0]), secs = Number(Deno.args[1]);
const end = Date.now() + secs * 1000;
const body = '{"hello":"world"}';
const req = new TextEncoder().encode("POST / HTTP/1.1\r\nhost: x\r\ncontent-type: application/json\r\ncontent-length: " + body.length + "\r\n\r\n" + body);
let n = 0;
async function worker() {
  const c = await Deno.connect({ hostname: "127.0.0.1", port: 18329 });
  const buf = new Uint8Array(4096);
  while (Date.now() < end) { await c.write(req); let got = ""; while (!got.includes(body)) { const k = await c.read(buf); if (k === null) return; got += new TextDecoder().decode(buf.subarray(0, k)); } n++; }
  c.close();
}
await Promise.all(Array.from({ length: C }, worker));
console.log("requests", n);
