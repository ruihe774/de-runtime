// Node steady-state variant for a fair comparison with main-steady.mjs.
import { Worker } from "node:worker_threads";

const msgCount = Number(process.argv[2] ?? "100000");
let start = 0;
let started = false;
const worker = new Worker(new URL("./ready-node-worker.mjs", import.meta.url), {
  type: "module",
});

worker.on("message", (data) => {
  if (!started && data === "ready") {
    started = true;
    start = performance.now();
    worker.postMessage(0);
    return;
  }
  if (data >= msgCount) {
    const elapsed = performance.now() - start;
    console.log(`messages=${msgCount} steady_ms=${elapsed.toFixed(1)}`);
    worker.terminate();
  } else {
    worker.postMessage(data + 1);
  }
});

worker.postMessage("init");
