// Probe: is the JS-reachable buffer that Deno.TcpConn.write() borrows still
// shared with JS while the async write op is pending?
const port = Number(Deno.args[0]);
const conn = await Deno.connect({ hostname: "127.0.0.1", port });

// Fill the kernel send buffer so the next write cannot complete synchronously.
const filler = new Uint8Array(8 * 1024 * 1024).fill(0x42);
const fillerP = conn.write(filler);

// Target buffer: starts as 0x41. If Rust copies/detaches it at call time, the
// server can never see 0x5a. If the op borrows the V8 backing store across the
// await, bytes written after the mutation below contain 0x5a.
const buf = new Uint8Array(16 * 1024 * 1024).fill(0x41);
const targetP = conn.write(buf);

// The server sleeps before reading, so the write op is pending here. Mutate
// the buffer from JS on a macrotask while the op holds it.
await new Promise((r) => setTimeout(r, 500));
for (let i = 0; i < buf.length; i += 4096) buf[i] = 0x5a;
const n = await targetP;
console.log("target write resolved n =", n, "of", buf.length);
await new Promise((r) => setTimeout(r, 1500));
conn.close();
await fillerP;
