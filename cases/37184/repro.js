// denoland/deno#37184 needs node:async_hooks (AsyncLocalStorage/AsyncResource)
// and node:test. Check whether this fork exposes any of the required surface.
console.log("AsyncLocalStorage global:", typeof globalThis.AsyncLocalStorage);
console.log("Deno.core:", typeof Deno.core);
for (const spec of ["node:async_hooks", "node:test"]) {
  try {
    await import(spec);
    console.log(spec + ": LOADED");
  } catch (e) {
    console.log(spec + ": REJECTED " + e.message);
  }
}
// The dynamic import mechanism itself is retained:
try {
  const mod = await import("data:text/javascript,export default 1");
  console.log("data: dynamic import default =", mod.default);
} catch (e) {
  console.log("data: dynamic import FAILED", e.message);
}
