// Adaptation of the issue comment's Deno.serve repro using the retained
// Deno[Deno.internal].core AsyncVariable primitive (node:async_hooks is removed).
const core = Deno[Deno.internal].core;
const av = new core.AsyncVariable();

// AsyncLocalStorage.run-like: enter on a later microtask so the caller's
// continuation is not captured with the temporary store, and restore after.
function run(store, fn) {
  return Promise.resolve().then(async () => {
    const prev = av.enter(store);
    try {
      return await fn();
    } finally {
      core.setAsyncContext(prev);
    }
  });
}

const server = Deno.serve(
  { hostname: "127.0.0.1", port: 0, onListen() {} },
  () => new Response(String(av.get())),
);
const request = async () =>
  await (await fetch(`http://127.0.0.1:${server.addr.port}/`)).text();

console.log("before:", await request());

await run("LEAKED", async () => {
  if (Deno.env.get("SKIP_IMPORT") !== "1") {
    await import("data:text/javascript,export default 1");
  }
});

await new Promise((r) => setTimeout(r, 0));
console.log("after: ", await request());
console.log("again: ", await request());
console.log("outside the handler:", av.get());

await server.shutdown();
