// Local Node reference (v22) using node:worker_threads, the API the issue used.
// Deno in this fork has no node:worker_threads, so its numbers above are the
// retained web Worker surface; this is context only.
const { Worker } = require("node:worker_threads");
const worker = new Worker(__dirname + "/echo_worker_threads.cjs");
let nextId = 0;
const pending = new Map();
let readyResolve;
const ready = new Promise((r) => (readyResolve = r));
let doneResolve;
worker.on("message", (m) => {
  if (m && m.ready) return readyResolve();
  if (m && m.done) return doneResolve(m.count);
  const cb = pending.get(m.id);
  if (cb) { pending.delete(m.id); cb(m.data); }
});
(async () => {
  await ready;
  function roundTrip(payload) {
    return new Promise((resolve) => {
      const id = ++nextId;
      pending.set(id, resolve);
      worker.postMessage({ id, data: payload });
    });
  }
  async function pingPong(n, payload) {
    await roundTrip(payload);
    const t0 = performance.now();
    for (let i = 0; i < n; i++) await roundTrip(payload);
    const ms = performance.now() - t0;
    return { n, ms, usPerRt: (ms * 1000) / n };
  }
  async function fireAndForget(n) {
    const completion = new Promise((r) => (doneResolve = r));
    const t0 = performance.now();
    for (let i = 0; i < n; i++) worker.postMessage({ seq: i });
    worker.postMessage({ done: true, count: n });
    const count = await completion;
    const ms = performance.now() - t0;
    return { n, ms, usPerMsg: (ms * 1000) / n, count };
  }
  const RT_N = 20000;
  const results = [];
  results.push(await pingPong(RT_N, 0));
  results.push(await pingPong(RT_N, new Array(100).fill(1)));
  results.push(await pingPong(RT_N, new Array(2000).fill(1)));
  results.push(await fireAndForget(100000));
  console.log(JSON.stringify(results));
  await worker.terminate();
})();
