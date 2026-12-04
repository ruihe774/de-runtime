// Main script for the positive control worker that finishes.
const worker = new Worker(
  new URL("./worker_finish.js", import.meta.url).href,
  { type: "module" },
);
console.log("main: worker constructed", worker.constructor.name);
