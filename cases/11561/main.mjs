// denoland/deno#11561 main side: ping-pong msgCount round-trips with a module
// worker, timing the same way the original benchmark does (start before the
// Worker is constructed).
const msgCount = Number(Deno.args[0] ?? "100000");
const start = performance.now();
console.log("Sending", msgCount, " messages ...");

const worker = new Worker(new URL("./worker.mjs", import.meta.url).href, {
  type: "module",
});

worker.onmessage = (msg) => {
  if (msg.data >= msgCount) {
    const elapsed = performance.now() - start;
    console.log(`messages=${msgCount} elapsed_ms=${elapsed.toFixed(1)}`);
    worker.terminate();
    Deno.exit(0);
  } else {
    worker.postMessage(msg.data + 1);
  }
};

worker.postMessage(0);
