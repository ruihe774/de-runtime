// Issue 35655 (adapted): terminate a module Worker, then let the main module
// finish immediately, while V8 coverage collection is enabled.
const worker = new Worker(new URL("./worker_big.js", import.meta.url).href, {
  type: "module",
});
const ready = Promise.withResolvers();
worker.onmessage = (e) => {
  if (e.data === "ready") ready.resolve();
};
worker.onerror = (e) => ready.reject(e.error ?? e.message);
await ready.promise;
console.log("worker ready");
worker.terminate();
console.log("worker terminated");
