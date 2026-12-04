// Steady-state variant: the timer starts only after the worker is up and has
// signalled readiness, isolating message passing from worker startup.
const msgCount = Number(Deno.args[0] ?? "100000");
let start = 0;
let started = false;
const worker = new Worker(new URL("./ready-worker.mjs", import.meta.url).href, {
  type: "module",
});

function finish() {
  const elapsed = performance.now() - start;
  console.log(`messages=${msgCount} steady_ms=${elapsed.toFixed(1)}`);
  worker.terminate();
  Deno.exit(0);
}

worker.onmessage = (msg) => {
  if (!started && msg.data === "ready") {
    started = true;
    start = performance.now();
    worker.postMessage(0);
    return;
  }
  if (msg.data >= msgCount) finish();
  else worker.postMessage(msg.data + 1);
};

worker.postMessage("init");
