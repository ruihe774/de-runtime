// Control for denoland/deno#15358: with the event loop kept alive by a timer,
// the Atomics.waitAsync timeout is delivered and the promise resolves.
const sab = new SharedArrayBuffer(4);
const int32 = new Int32Array(sab);
const start = Date.now();

Atomics.waitAsync(int32, 0, 0, 500).value.then((result) => {
  console.log(`resolved: ${result} after ${Date.now() - start}ms`);
});
setTimeout(() => console.log("keepalive timer fired"), 700);
