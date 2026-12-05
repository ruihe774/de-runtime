/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
addEventListener("load", () => console.log("load"));
addEventListener("beforeunload", () => console.log("beforeunload"));
addEventListener("unload", () => console.log("unload"));
console.log("main");
setTimeout(() => console.log("timer"), 5);
