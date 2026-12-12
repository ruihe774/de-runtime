// Main script whose only pending work is a worker awaiting a never-resolved promise.
const worker = new Worker(
  new URL("./worker.js", import.meta.url).href,
  { type: "module" },
);
console.log("main: worker constructed", worker.constructor.name);
