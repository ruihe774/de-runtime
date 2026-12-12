// Observes whether a microtask checkpoint runs between two messages that were
// already queued by the receive loop (acceptance item: no microtask per
// message). If delivery were a single synchronous drain, msg2/msg3 would be
// dispatched before the microtask scheduled from msg1's handler.
const worker = new Worker(new URL("./burst_worker.js", import.meta.url), {
  type: "module",
});
const log = [];
worker.onmessage = (e) => {
  if (e.data && e.data.ready) {
    worker.postMessage("go");
    return;
  }
  log.push(`msg${e.data}`);
  if (e.data === 1) queueMicrotask(() => log.push("microtask-scheduled-by-msg1"));
  if (e.data === 3) setTimeout(() => {
    console.log(JSON.stringify(log));
    worker.terminate();
  }, 50);
};
