// Control: live idle worker that is never terminated; main clears its timer.
// Shows whether the process normally waits for a running worker at all.
const worker = new Worker(new URL("./worker_idle.js", import.meta.url).href, {
  type: "module",
});

let beats = 0;
const timer = setInterval(() => {
  beats++;
  console.log("heartbeat " + beats);
}, 500);

setTimeout(() => {
  console.log("main done, beats=" + beats);
  clearInterval(timer);
}, 5000);
