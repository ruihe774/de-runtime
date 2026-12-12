const w = new Worker(new URL("./spin_worker.js", import.meta.url), {
  type: "module",
});
setTimeout(() => {
  console.log("main: terminating spinning worker");
  w.terminate();
}, 1000);
setTimeout(() => {
  console.log("main: still alive, exiting");
}, 2500);
