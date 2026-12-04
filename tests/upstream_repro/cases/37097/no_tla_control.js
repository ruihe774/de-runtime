// Control: same dynamic import of an already fully evaluated module resolves
// immediately, which is correct.
globalThis.settled = "pending";
setTimeout(() => {
  console.log("CONTROL " + JSON.stringify({
    settled: globalThis.settled,
    observed: globalThis.observed,
  }));
}, 100);
import("./no_tla_dep.js").then((ns) => {
  globalThis.settled = "resolved";
  globalThis.observed = "value=" + ns.value;
});
