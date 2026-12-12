// Positive control: explicitly binding 127.0.0.1 accepts the IPv4 client.
const listener = Deno.listen({ hostname: "127.0.0.1", port: 0 });
const port = listener.addr.port;
console.log("listener.addr =", JSON.stringify(listener.addr));
try {
  const conn = await Deno.connect({ hostname: "127.0.0.1", port });
  conn.close();
  console.log("ipv4: connected");
} catch (e) {
  console.log(`ipv4: ${e.name}: ${e.message}`);
}
listener.close();
