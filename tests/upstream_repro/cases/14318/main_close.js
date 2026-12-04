const worker = new Worker(new URL("./worker_close.js", import.meta.url).href, { type: "module" });
console.log("main: worker constructed", worker.constructor.name);
