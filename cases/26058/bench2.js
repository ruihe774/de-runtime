const N = Number(Deno.args[0] ?? 200);
const url = new URL("./w.js", import.meta.url).href;
const gc = globalThis.gc;
const report = (tag) => {
  if (gc) gc();
  const m = Deno.memoryUsage();
  console.log(`${tag}\trss=${(m.rss/1e6).toFixed(2)}MB\theapUsed=${(m.heapUsed/1e6).toFixed(2)}MB`);
};
report("start");
const t0 = performance.now();
for (let i = 1; i <= N; i++) {
  const w = new Worker(url, { type: "module" });
  await new Promise((resolve, reject) => { w.onmessage = resolve; w.onerror = reject; w.postMessage("1 + 1"); });
  w.terminate();
  if (i % 500 === 0) report(String(i));
}
report("end");
for (const ms of [1000, 2000, 5000]) {
  await new Promise((r) => setTimeout(r, ms));
  report("idle+" + ms);
}
console.log("elapsed_ms=" + Math.round(performance.now() - t0));
