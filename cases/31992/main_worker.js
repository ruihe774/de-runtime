// Issue 31992: main thread with a worker that has permissions: "none".
// The worker's initial module graph is a local worker script; the script then
// imports a remote module in one of three ways.
const workerUrl = new URL(Deno.args[0], import.meta.url).href;
const w = new Worker(workerUrl, {
  type: "module",
  deno: { permissions: "none" },
});
const done = Promise.withResolvers();
w.onmessage = (e) => {
  console.log("worker result:", e.data);
  done.resolve();
};
w.onerror = (e) => {
  console.log("worker error:", e.message);
  e.preventDefault();
  done.resolve();
};
const timer = setTimeout(() => {
  console.log("main: timed out waiting for worker");
  done.resolve();
}, 5000);
await done.promise;
clearTimeout(timer);
w.terminate();
