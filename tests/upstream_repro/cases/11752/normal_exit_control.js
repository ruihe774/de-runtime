// Positive control for issue 11752: with no signal involved, the runtime
// reaches the normal exit path and dispatches `unload`.
globalThis.addEventListener("unload", () => {
  console.log("UNLOAD_DISPATCHED");
});
globalThis.addEventListener("beforeunload", () => {
  console.log("BEFOREUNLOAD_DISPATCHED");
});
console.log("READY");
setTimeout(() => {
  console.log("EVENT_LOOP_DONE");
}, 100);
