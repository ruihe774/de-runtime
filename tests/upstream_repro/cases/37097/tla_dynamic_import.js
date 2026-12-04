// A cached dynamic import() of the main module while its top-level await is
// still pending. Per the report the import must stay pending until the
// evaluation settles; the fast path resolves it immediately with the
// namespace whose `value` export is still in TDZ.
globalThis.entered = true;
globalThis.settled = "pending";
globalThis.observed = "none";

queueMicrotask(() => {
  import(import.meta.url).then((ns) => {
    globalThis.settled = "resolved";
    try {
      globalThis.observed = "value=" + ns.value;
    } catch (e) {
      globalThis.observed = "throw " + e.name + ": " + e.message;
    }
  }, (e) => {
    globalThis.settled = "rejected: " + e;
  });
});

setTimeout(() => {
  console.log("BEFORE_RELEASE " + JSON.stringify({
    entered: globalThis.entered === true,
    completed: globalThis.completed === true,
    settled: globalThis.settled,
    observed: globalThis.observed,
  }));
  globalThis.release();
}, 300);

await new Promise((r) => { globalThis.release = r; });
globalThis.completed = true;
export const value = 42;
