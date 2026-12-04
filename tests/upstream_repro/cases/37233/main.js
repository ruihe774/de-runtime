// Main thread: termininate the worker while it is stuck in the `then` getter
// that runs as part of settling WebAssembly.compile's promise.
const w = new Worker(new URL("./wasm_worker.js", import.meta.url), {
  type: "module",
});
setTimeout(() => {
  console.log("main: terminating worker");
  w.terminate();
}, 1000);
setTimeout(() => {
  console.log("main: still alive, exiting");
}, 2500);
