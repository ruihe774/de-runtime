const worker = new Worker(new URL("./worker.ts", import.meta.url), {
  type: "module",
  deno: { permissions: { import: false } },
});
await new Promise<void>((resolve) => {
  worker.onmessage = () => resolve();
  worker.onerror = (e) => { console.log("WORKER_ERROR", e.message); resolve(); };
  worker.postMessage(null);
});
