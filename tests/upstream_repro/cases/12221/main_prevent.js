const worker = new Worker(new URL("./worker_prevent.js", import.meta.url), {
  type: "module",
});
worker.addEventListener("error", (e) => {
  console.log("MAIN worker-error event: " + e.message);
});
worker.addEventListener("message", (e) => console.log("MAIN message: " + e.data));
setTimeout(() => console.log("MAIN still alive after 1s"), 1000);
