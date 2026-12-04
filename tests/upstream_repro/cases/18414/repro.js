// Issue 18414: repeated Worker create + terminate shows steadily rising RSS.
//
// Adapted from the issue's index.ts: same create/terminate pattern and the
// same RSS sampling via Deno.memoryUsage(). Count is bounded (N argv[1],
// default 600) instead of 10000 so this stays a small, safe measurement.
// The main process is the same binary; RSS covers the process and its worker
// threads.

const N = Number(Deno.args[0] ?? 600);
const settleMs = Number(Deno.args[1] ?? 500);
const href = new URL("./worker.js", import.meta.url).href;
const startingMemory = Deno.memoryUsage().rss;
const samples = [];

for (let i = 1; i <= N; i++) {
  const w = new Worker(href, { type: "module" });
  w.terminate();
  if (i % 100 === 0) {
    const newMemory = Deno.memoryUsage().rss;
    const sample = {
      i,
      rss: newMemory,
      delta: newMemory - startingMemory,
      perWorker: Math.round((newMemory - startingMemory) / i),
    };
    samples.push(sample);
    console.log(JSON.stringify(sample));
  }
}

// Give terminated workers time to finish teardown, then measure again.
await new Promise((r) => setTimeout(r, settleMs));
const finalRss = Deno.memoryUsage().rss;
console.log(JSON.stringify({ finalRss, finalDelta: finalRss - startingMemory, settleMs }));
// Diagnostic only; /proc is a special path, so this needs --allow-all.
try {
  const status = Deno.readTextFileSync("/proc/self/status");
  const lines = status.split("\n").filter((l) =>
    /^(Threads|VmRSS|VmSize):/.test(l)
  );
  console.log("proc status: " + lines.join(" | "));
} catch (e) {
  console.log("proc status unavailable: " + String(e.message).slice(0, 80));
}
console.log(`workers=${N} startRss=${startingMemory} finalRss=${finalRss} delta=${finalRss - startingMemory} perWorker=${Math.round((finalRss - startingMemory) / N)}`);
