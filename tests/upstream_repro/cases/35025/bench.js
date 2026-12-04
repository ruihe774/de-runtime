// Adapted from issue 35025: node:worker_threads -> the retained web Worker
// receive loop. Measures ping-pong (strict, one outstanding message) versus
// fire-and-forget (burst drained by the receive loop's sync batch path).
const url = new URL("./echo_worker.js", import.meta.url);
const worker = new Worker(url, { type: "module" });

let nextId = 0;
const pending = new Map();
let readyResolve;
const ready = new Promise((r) => (readyResolve = r));
let doneResolve;
worker.onmessage = (e) => {
  const m = e.data;
  if (m && m.ready) return readyResolve();
  if (m && m.done) return doneResolve(m.count);
  const cb = pending.get(m.id);
  if (cb) {
    pending.delete(m.id);
    cb(m.data);
  }
};
await ready;

function roundTrip(payload) {
  return new Promise((resolve) => {
    const id = ++nextId;
    pending.set(id, resolve);
    worker.postMessage({ id, data: payload });
  });
}

async function pingPong(n, payload) {
  await roundTrip(payload); // warmup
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
worker.terminate();
