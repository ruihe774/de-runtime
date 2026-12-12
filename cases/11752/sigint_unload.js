// Issue 11752: is the `unload` event dispatched when the process receives
// SIGINT (as the browser does when a page is closed)?
globalThis.addEventListener("unload", () => {
  console.log("UNLOAD_DISPATCHED");
});
globalThis.addEventListener("beforeunload", () => {
  console.log("BEFOREUNLOAD_DISPATCHED");
});
console.log("READY");
// Keep the event loop alive so the process can receive SIGINT.
setInterval(() => {}, 1000);
