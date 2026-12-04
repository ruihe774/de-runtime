// Node baseline for denoland/deno#11561, same ping-pong shape with
// node:worker_threads.
import { Worker } from "node:worker_threads";

const msgCount = Number(process.argv[2] ?? "100000");
const start = performance.now();
console.log("Sending", msgCount, " messages ...");

const worker = new Worker(new URL("./node-worker.mjs", import.meta.url), {
  type: "module",
});

worker.on("message", (data) => {
  if (data >= msgCount) {
    const elapsed = performance.now() - start;
    console.log(`messages=${msgCount} elapsed_ms=${elapsed.toFixed(1)}`);
    worker.terminate();
  } else {
    worker.postMessage(data + 1);
  }
});

worker.postMessage(0);
