const { parentPort } = require("node:worker_threads");
parentPort.on("message", (m) => {
  if (m && m.done) {
    parentPort.postMessage({ done: true, count: m.count });
    return;
  }
  parentPort.postMessage(m);
});
parentPort.postMessage({ ready: true });
