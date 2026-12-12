const worker = new Worker(new URL("./worker_sync.js", import.meta.url), {
  type: "module",
});
worker.addEventListener("error", (e) => {
  console.log("MAIN worker-error event: " + e.message);
});
setTimeout(() => console.log("MAIN still alive after 1s"), 1000);
