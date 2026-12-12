// Issue 37205: WebIDL required-argument errors name the wrong method.
// Exercise the three retained built-ins and print constructor + message.

function show(label, fn) {
  try {
    fn();
    console.log(label + " => NO ERROR");
  } catch (e) {
    console.log(label + " => " + e.constructor.name + ": " + e.message);
  }
}

show("FormData.delete", () => new FormData().delete());
show("performance.getEntriesByType", () => performance.getEntriesByType());

const w = new Worker(new URL("./worker.js", import.meta.url).href, {
  type: "module",
});
show("Worker.postMessage", () => w.postMessage());
w.terminate();
