// Negative control: same AsyncVariable + Deno.serve, no dynamic import in scope.
const core = Deno[Deno.internal].core;
const av = new core.AsyncVariable();
function run(store, fn) {
  return Promise.resolve().then(async () => {
    const prev = av.enter(store);
    try { return await fn(); } finally { core.setAsyncContext(prev); }
  });
}
const server = Deno.serve(
  { hostname: "127.0.0.1", port: 0, onListen() {} },
  () => new Response(String(av.get())),
);
const request = async () => await (await fetch(`http://127.0.0.1:${server.addr.port}/`)).text();
console.log("before:", await request());
await run("LEAKED", async () => { await new Promise((r) => setTimeout(r, 10)); });
await new Promise((r) => setTimeout(r, 0));
console.log("after: ", await request());
console.log("again: ", await request());
console.log("outside the handler:", av.get());
await server.shutdown();
