// Issue 35024: the reported item is a per-message overhead plan for the Web
// Worker main-side receive loop (and dispatch/allocation); this checks that
// the retained postMessage path delivers messages correctly and reports the
// wall time for a bounded 5000-message ping-pong and a 5000-message burst.
const N = 5000;
const worker = new Worker(new URL("./worker.ts", import.meta.url).href, {
  type: "module",
});

let phase = "ping";
let count = 0;
const t0 = performance.now();

worker.onmessage = (event) => {
  if (phase === "ping") {
    count++;
    if (count < N) {
      worker.postMessage(count);
    } else {
      const pingMs = performance.now() - t0;
      console.log(`pingpong received=${count} elapsed_ms=${pingMs.toFixed(1)}`);
      phase = "burst";
      count = 0;
      console.log("burst start");
      worker.postMessage({ burst: N });
    }
  } else if (phase === "burst") {
    count++;
    if (count === N) {
      const t1 = performance.now();
      console.log(`burst received=${count} elapsed_ms=${(t1 - t0).toFixed(1)}`);
      worker.terminate();
      Deno.exit(0);
    }
  }
};

worker.postMessage(0);
setTimeout(() => {
  console.log(`FAIL: timed out phase=${phase} count=${count}`);
  Deno.exit(1);
}, 10000);
