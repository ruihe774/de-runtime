/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// Nested workers, and state shared between workers: BroadcastChannel,
// SharedArrayBuffer and blob URLs.
const sab = new SharedArrayBuffer(4);
const view = new Int32Array(sab);
const blobUrl = URL.createObjectURL(
  new Blob(["postMessage('blob worker')"], { type: "text/javascript" }),
);

const inner = `
  const bc = new BroadcastChannel("smoke");
  bc.onmessage = (e) => { postMessage("inner got " + e.data); bc.close(); };
  self.onmessage = (e) => {
    Atomics.store(new Int32Array(e.data), 0, 7);
    postMessage("ready");
  };
`;
const outer = `
  self.onmessage = (e) => {
    const nested = new Worker(
      "data:text/javascript," + encodeURIComponent(${JSON.stringify(inner)}),
      { type: "module" },
    );
    nested.onmessage = (m) => postMessage(m.data);
    nested.postMessage(e.data);
  };
`;
const worker = new Worker("data:text/javascript," + encodeURIComponent(outer), {
  type: "module",
});
const bc = new BroadcastChannel("smoke");
const seen = [];
worker.onmessage = (e) => {
  seen.push(e.data);
  if (e.data === "ready") bc.postMessage("hello");
  if (e.data === "inner got hello") {
    const blobWorker = new Worker(blobUrl, { type: "module" });
    blobWorker.onmessage = (b) => {
      console.log(seen.join(","), view[0], b.data);
      bc.close();
      worker.terminate();
      blobWorker.terminate();
    };
  }
};
worker.postMessage(sab);
