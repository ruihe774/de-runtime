// Issue 23960 adapted: read a TLS connection whose peer closes without
// close_notify. Expected: done=true (clean EOF). Observed on fork: error.
const enc = new TextEncoder();
const port = Number(Deno.args[0]);
const conn = await Deno.connectTls({ hostname: "127.0.0.1", port });
await conn.write(enc.encode("GET / HTTP/1.0\r\n\r\n"));
const reader = conn.readable.getReader();
let total = 0;
try {
  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      console.log("RESULT=done=true after " + total + " bytes (clean EOF)");
      break;
    }
    total += value.byteLength;
  }
} catch (e) {
  console.log("RESULT=read error after " + total + " bytes: " + e.name + ": " + e.message);
}
try { conn.close(); } catch (_) {}
