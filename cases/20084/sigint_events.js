// Issue 20084 subclaim 2: SIGINT should trigger beforeunload/unload if the
// runtime handles the signal; keep the program alive until interrupted.
globalThis.addEventListener("beforeunload", () => console.log("beforeunload"));
globalThis.addEventListener("unload", () => console.log("unload"));
console.log("start");
setInterval(() => {}, 1000);
