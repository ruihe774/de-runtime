// Positive control for issue 35655: same worker termination, but the main
// module stays alive briefly afterwards so the worker can finish its coverage
// write before the process exits.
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
console.log("worker terminated; waiting 1s");
await new Promise((resolve) => setTimeout(resolve, 1000));
console.log("main exits");
