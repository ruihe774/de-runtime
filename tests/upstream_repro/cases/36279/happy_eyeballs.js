// Issue 36279: fetch() does not fall back to IPv4 when the IPv6 path accepts
// TCP but never sends response data. Adapted from the issue's self-contained
// repro; the private /etc/hosts mount (see run.sh) makes localhost resolve to
// both ::1 and 127.0.0.1, as on the reporter's dual-stack machine.
const ipv4Server = Deno.serve({
  hostname: "127.0.0.1",
  port: 0,
  onListen() {},
}, () => new Response("ok from ipv4"));
const PORT = ipv4Server.addr.port;

let ipv6Listener;
try {
  ipv6Listener = Deno.listen({ hostname: "::1", port: PORT, transport: "tcp" });
} catch (e) {
  console.log("ipv6 listen unavailable:", e.name + ": " + e.message);
  await ipv4Server.shutdown();
  Deno.exit(2);
}
console.log(`[ipv4] listening on 127.0.0.1:${PORT}`);
console.log(`[ipv6] blackhole on [::1]:${PORT}`);

const conns = [];
const acceptLoop = (async () => {
  try {
    for await (const conn of ipv6Listener) {
      console.log("[ipv6] accepted connection (blackholing)");
      conns.push(conn);
    }
  } catch { /* closed */ }
})();
await new Promise((r) => setTimeout(r, 200));

console.log(`\nfetch('http://localhost:${PORT}/') with 2500ms timeout...`);
const start = performance.now();
try {
  const resp = await fetch(`http://localhost:${PORT}/`, {
    signal: AbortSignal.timeout(2500),
  });
  const body = await resp.text();
  console.log(`"${body}" in ${(performance.now() - start).toFixed(0)}ms`);
} catch (e) {
  console.log(`failed in ${(performance.now() - start).toFixed(0)}ms: ${e.name}: ${e.message}`);
}

console.log(`\nfetch('http://127.0.0.1:${PORT}/') (control)...`);
const start2 = performance.now();
const resp2 = await fetch(`http://127.0.0.1:${PORT}/`);
console.log(`"${await resp2.text()}" in ${(performance.now() - start2).toFixed(0)}ms`);

for (const c of conns) {
  try {
    c.close();
  } catch { /* */ }
}
ipv6Listener.close();
await acceptLoop;
await ipv4Server.shutdown();
