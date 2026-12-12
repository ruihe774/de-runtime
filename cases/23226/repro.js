// Issue 23226: binding a hostname that has both IPv4 and IPv6 addresses.
// `dualhost` is a stand-in for `localhost` in an environment where the
// resolver returns both families (patched /etc/hosts inside a private mount
// namespace; no system files are modified).
const listener = Deno.listen({ hostname: "dualhost", port: 0 });
const port = listener.addr.port;
console.log("listener.addr =", JSON.stringify(listener.addr));

async function tryConnect(hostname) {
  try {
    const conn = await Deno.connect({ hostname, port });
    conn.close();
    return "connected";
  } catch (e) {
    return `${e.name}: ${e.message}`;
  }
}

const v4 = await tryConnect("127.0.0.1");
const v6 = await tryConnect("::1");
console.log(JSON.stringify({ ipv4: v4, ipv6: v6 }));
listener.close();
