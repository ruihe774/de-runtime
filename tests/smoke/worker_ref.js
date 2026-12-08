/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// Worker ref/unref through Deno.x.symbols.ref/unref: the Worker methods, the
// WorkerOptions key and the worker's own global scope. The process must end
// by itself in the modes that unref (it would hang if the worker stayed
// refed, so an unrefed watchdog timer fails it instead); "ref" and "state"
// check the opposite: the refed worker keeps the process alive.
import { assert } from "./assert.ts";

const { ref, unref } = Deno.x.symbols;
const mode = Deno.args[0];

if (
  typeof WorkerGlobalScope !== "undefined" &&
  self instanceof WorkerGlobalScope
) {
  addEventListener("message", (e) => {
    if (e.data === "unref") self[unref]();
    else if (e.data === "ref") self[ref]();
  });
  postMessage("ready");
} else {
  // A worker that never ends on its own.
  const src = "data:application/javascript,setInterval(() => {}, 1 << 30);";
  const watchdog = setTimeout(() => {
    console.log("hang");
    Deno.exit(1);
  }, 5000);
  Deno.unrefTimer(watchdog);

  if (mode === "keys") {
    assert(typeof ref === "symbol" && typeof unref === "symbol", "symbols");
    assert(typeof Worker.prototype[ref] === "function", "Worker ref");
    assert(typeof Worker.prototype[unref] === "function", "Worker unref");
    assert(!("ref" in Worker.prototype), "no string keys");
    assert(!("unref" in Worker.prototype), "no string keys");
    console.log("ok");
  } else if (mode === "options") {
    new Worker(src, { type: "module", [ref]: false });
    console.log("ok");
  } else if (mode === "unref") {
    const w = new Worker(src, { type: "module" });
    w[unref]();
    w[unref]();
    console.log("ok");
  } else if (mode === "ref") {
    // ref/unref are a state, not a counter: the last call wins. The timer is
    // unrefed, so it only fires if the refed worker keeps the process alive;
    // an unrefed worker would let the process end first, without "ok".
    const w = new Worker(src, { type: "module", [ref]: false });
    w[ref]();
    w[ref]();
    w[unref]();
    w[ref]();
    w[ref]();
    Deno.unrefTimer(
      setTimeout(() => {
        console.log("ok");
        w.terminate();
      }, 300),
    );
  } else if (mode === "state") {
    // Two unrefs then one ref: refed again (a counter would leave -1).
    const w = new Worker(src, { type: "module" });
    w[unref]();
    w[unref]();
    w[ref]();
    Deno.unrefTimer(
      setTimeout(() => {
        console.log("ok");
        w.terminate();
      }, 300),
    );
  } else if (mode === "self") {
    const w = new Worker(import.meta.url, { type: "module" });
    w.onmessage = (e) => {
      if (e.data === "ready") {
        w.postMessage("unref");
        console.log("ok");
      }
    };
  }
}
