// Issue 13591 claim 2: terminating a worker blocked in Deno.flockSync.
// A helper process (lock_holder.py) holds an exclusive flock on locked.txt for
// 60s, so the worker blocks inside Deno.flockSync(file.rid, true).
const worker = new Worker(new URL("./worker.js", import.meta.url).href, {
  type: "module",
});

let beats = 0;
const timer = setInterval(() => {
  beats++;
  console.log("heartbeat " + beats);
}, 500);

setTimeout(() => {
  console.log("calling worker.terminate()");
  worker.terminate();
  console.log("worker.terminate() returned");
}, 2500);

setTimeout(() => {
  console.log("main done, beats=" + beats);
  clearInterval(timer);
}, 5000);
