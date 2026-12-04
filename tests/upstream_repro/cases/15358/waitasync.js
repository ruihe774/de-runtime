// Adapted from denoland/deno#15358: await only on Atomics.waitAsync.
// Under the reported defect the event loop has nothing else pending and exits
// before the wait resolves, producing "Top-level await promise never resolved".
const sab = new SharedArrayBuffer(4);
const int32 = new Int32Array(sab);

const start = Date.now();
const result = await Atomics.waitAsync(int32, 0, 0, 500).value;
console.log(`resolved: ${result} after ${Date.now() - start}ms`);
