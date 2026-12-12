// Adapted repro for denoland/deno#16949 on localhost (no www.baidu.com).
// Original: `requestStream.pipeThrough(Deno.TcpConn)` then return the conn's
// readable as an HTTP response body. Claim: the client sends FIN/closes the
// TCP connection as soon as the request ReadableStream closes, before the
// server's response is read.
//
// Usage: de-runtime run --allow-net=127.0.0.1 repro.js <pipeThrough|closeWrite>
const mode = Deno.args[0] ?? "pipeThrough";
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function withTimeout(p, ms, label) {
  let timer;
  return Promise.race([
    p.finally(() => clearTimeout(timer)),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`timeout: ${label}`)), ms);
    }),
  ]);
}

const listener = Deno.listen({ hostname: "127.0.0.1", port: 0 });
const port = listener.addr.port;
console.log(`server_listening=${port} mode=${mode}`);

let serverSawEofBeforeResponse = null;
let serverWriteError = null;
let serverResponseWritten = false;

const serverTask = (async () => {
  const conn = await listener.accept();
  const buf = new Uint8Array(4096);
  let request = "";
  // Read until the request headers are complete.
  while (!request.includes("\r\n\r\n")) {
    const n = await conn.read(buf);
    if (n === null) break;
    request += decoder.decode(buf.subarray(0, n));
  }
  console.log(`server_got_request=${JSON.stringify(request.trim())}`);

  // Watch for peer EOF while we "think" before replying.
  const eofRead = conn.read(buf).then((n) => (n === null ? "EOF" : "DATA"));
  const eofResult = await Promise.race([
    eofRead,
    new Promise((resolve) => setTimeout(() => resolve("no-EOF-yet"), 400)),
  ]);
  serverSawEofBeforeResponse = eofResult;
  console.log(`server_eof_before_response=${eofResult}`);

  await new Promise((r) => setTimeout(r, 50));
  try {
    const n = await withTimeout(
      conn.write(encoder.encode("HTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\nhello")),
      1000,
      "server write",
    );
    serverResponseWritten = true;
    console.log(`server_wrote_response_bytes=${n}`);
  } catch (e) {
    serverWriteError = `${e.name}: ${e.message}`;
    console.log(`server_write_error=${serverWriteError}`);
  }
  try {
    conn.close();
  } catch { /* already closed */ }
  listener.close();
})();

const conn = await Deno.connect({ hostname: "127.0.0.1", port });
let clientBytes = 0;
let clientOutcome = "";
let pipeToError = null;

if (mode === "pipeThrough") {
  const reqStream = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode("GET / HTTP/1.1\r\n"));
      controller.enqueue(encoder.encode("Host: 127.0.0.1\r\n"));
      controller.enqueue(encoder.encode("Accept: */*\r\n\r\n"));
      controller.close();
    },
    cancel() {},
  });
  // Same construct as the issue: pipeThrough on the connection object.
  const proxyResp = reqStream.pipeThrough(conn);
  const reader = proxyResp.getReader();
  try {
    for (;;) {
      const { value, done } = await withTimeout(reader.read(), 2000, "client read");
      if (done) break;
      clientBytes += value.byteLength;
    }
    clientOutcome = "stream-done";
  } catch (e) {
    clientOutcome = `read-error: ${e.name}: ${e.message}`;
  }
} else {
  const writer = conn.writable.getWriter();
  try {
    await writer.write(
      encoder.encode("GET / HTTP/1.1\r\nHost: 127.0.0.1\r\nAccept: */*\r\n\r\n"),
    );
    await writer.releaseLock();
    await conn.closeWrite(); // half-close: FIN with the read side still open
  } catch (e) {
    pipeToError = `${e.name}: ${e.message}`;
  }
  const buf = new Uint8Array(4096);
  try {
    for (;;) {
      const n = await withTimeout(conn.read(buf), 2000, "client read");
      if (n === null) break;
      clientBytes += n;
      if (clientBytes >= 32) break;
    }
    clientOutcome = "read-finished";
  } catch (e) {
    clientOutcome = `read-error: ${e.name}: ${e.message}`;
  }
}

console.log(`client_bytes=${clientBytes} client_outcome=${clientOutcome}`);
if (pipeToError) console.log(`client_write_error=${pipeToError}`);
await withTimeout(serverTask, 3000, "server task").catch((e) =>
  console.log(`server_task_error=${e.message}`)
);
console.log(`server_saw_eof_before_response=${serverSawEofBeforeResponse}`);
console.log(`server_response_written=${serverResponseWritten}`);
if (serverWriteError) console.log(`server_write_error_recorded=${serverWriteError}`);
try { conn.close(); } catch { /* ignore */ }
try { listener.close(); } catch { /* ignore */ }
