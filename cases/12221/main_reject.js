const worker = new Worker(new URL("./worker_reject.js", import.meta.url), {
  type: "module",
});
worker.addEventListener("error", (e) => {
  console.log("MAIN worker-error event: " + e.message);
});
globalThis.addEventListener("error", () => {
  console.log("MAIN window-error event");
});
setTimeout(() => console.log("MAIN still alive after 1s"), 1000);
