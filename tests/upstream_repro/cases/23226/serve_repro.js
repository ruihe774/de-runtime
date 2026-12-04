// Same defect through Deno.serve (the service API named in the issue).
const server = Deno.serve(
  { hostname: "dualhost", port: 0, onListen: () => {} },
  () => new Response("ok"),
);
const port = server.addr.port;
console.log("server.addr =", JSON.stringify(server.addr));
async function tryFetch(host) {
  try {
    const res = await fetch(`http://${host}:${port}/`);
    return `HTTP ${res.status}`;
  } catch (e) {
    return `${e.name}: ${e.message}`;
  }
}
const v4 = await tryFetch("127.0.0.1");
const v6 = await tryFetch("[::1]");
console.log(JSON.stringify({ ipv4: v4, ipv6: v6 }));
await server.shutdown();
