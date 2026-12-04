const N = Number(Deno.args[0] ?? 200);
const url = new URL("./w.js", import.meta.url).href;
const gc = globalThis.gc;
const report = (i) => {
  if (gc) gc();
  const m = Deno.memoryUsage();
  console.log(`${i}\trss=${(m.rss/1e6).toFixed(1)}MB\theapUsed=${(m.heapUsed/1e6).toFixed(1)}MB`);
};
report(0);
const t0 = performance.now();
for (let i = 1; i <= N; i++) {
  const w = new Worker(url, { type: "module" });
  await new Promise((resolve, reject) => { w.onmessage = resolve; w.onerror = reject; w.postMessage("1 + 1"); });
  w.terminate();
  if (i % 100 === 0) { report(i); }
}
console.log("elapsed_ms=" + Math.round(performance.now() - t0));
