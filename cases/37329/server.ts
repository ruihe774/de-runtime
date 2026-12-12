const noop = () => {};
const sig = Deno.env.get("SIGNAL") === "1";
Deno.serve({ hostname: "127.0.0.1", port: 18329, onListen() {} }, async (req) => {
  if (sig) req.signal.addEventListener("abort", noop, { once: true });
  return Response.json(await req.json());
});
setInterval(() => { globalThis.gc?.(); console.log("heapUsed after GC MiB", (Deno.memoryUsage().heapUsed / 2 ** 20).toFixed(1)); }, 5000);
