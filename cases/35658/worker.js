// Issue 35658 worker: instantiate the shared-memory module and run spin(),
// which loops on memory.size until it reaches 3 pages, then returns the size.

import { moduleBytes } from "./wasm.js";

let mem;

self.onmessage = async (ev) => {
  const data = ev.data;
  if (data.type !== "init") return;
  mem = data.mem;
  let instance;
  try {
    ({ instance } = await WebAssembly.instantiate(data.bytes, { env: { mem } }));
  } catch (e) {
    postMessage({ type: "error", message: `instantiate: ${e}` });
    return;
  }
  postMessage({ type: "started", size: instance.exports.size() });
  const t0 = performance.now();
  const fn = instance.exports[data.fn ?? "spin"];
  try {
    const value = fn();
    postMessage({ type: "done", value, ms: performance.now() - t0 });
  } catch (e) {
    postMessage({ type: "trap", message: String(e), ms: performance.now() - t0 });
  }
};
