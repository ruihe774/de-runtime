// Scenario 2b: main module itself is remote, so the default --allow-import
// list (which includes the main module's host) is in effect, no explicit
// --allow-import flag. The worker still has permissions: "none".
const w = new Worker(new URL("./worker_static_remote.js", import.meta.url).href, {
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
