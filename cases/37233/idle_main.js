const w = new Worker(new URL("./idle_worker.js", import.meta.url), {
  type: "module",
});
w.onmessage = () => {
  console.log("main: worker ready, terminating");
  w.terminate();
};
setTimeout(() => {
  console.log("main: still alive, exiting");
}, 2500);
