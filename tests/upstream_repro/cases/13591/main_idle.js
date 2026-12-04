// Control counterpart of main.js: same scheduling, but the worker never takes
// the contended lock.
const worker = new Worker(new URL("./worker_idle.js", import.meta.url).href, {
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
