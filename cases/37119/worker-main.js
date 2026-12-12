// Main script for the worker-context part of denoland/deno#37119.
const worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
worker.onmessage = (event) => {
  console.log(event.data);
  worker.terminate();
};
worker.onerror = (event) => {
  console.log("worker error: " + event.message);
};
