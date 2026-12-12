// Variant from the issue body: conn.readable.pipeTo(Deno.stdout.writable),
// adapted to a byte-counting sink so stdout stays readable.
const enc = new TextEncoder();
const port = Number(Deno.args[0]);
const conn = await Deno.connectTls({ hostname: "127.0.0.1", port });
await conn.write(enc.encode("GET / HTTP/1.0\r\n\r\n"));
let total = 0;
try {
  await conn.readable.pipeTo(new WritableStream({
    write(chunk) { total += chunk.byteLength; },
  }));
  console.log("RESULT=pipeTo completed after " + total + " bytes");
} catch (e) {
  console.log("RESULT=pipeTo rejected after " + total + " bytes: " + e.name + ": " + e.message);
}
try { conn.close(); } catch (_) {}
