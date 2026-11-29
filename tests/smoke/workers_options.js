const worker = new Worker("data:text/javascript,postMessage(1)", {
  type: "module",
  env: { A: "1" },
  workerData: 1,
});
worker.onmessage = () => Deno.exit(0);
