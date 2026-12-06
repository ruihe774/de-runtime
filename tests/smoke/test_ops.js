/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// The exact ops exposed to user code. The test harness's permission ops
// (runtime/ops/permissions.rs) are only there with --enable-testing-features-do-not-use:
// they could undo a permission revocation. Workers never get them.
const core = Deno[Deno.internal].core;
const names = () => Object.keys(core.ops).sort().join(" ");
const worker = await new Promise((resolve, reject) => {
  const w = new Worker(
    "data:text/javascript,postMessage(Object.keys(Deno[Deno.internal].core.ops).sort())",
    { type: "module" },
  );
  w.onmessage = (e) => {
    w.terminate();
    resolve(e.data.join(" "));
  };
  w.onerror = (e) => {
    w.terminate();
    reject(e.error ?? new Error(e.message));
  };
});
console.log(names());
console.log("worker:", worker);
