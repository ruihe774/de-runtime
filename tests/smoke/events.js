// deno-lint-ignore-file no-console
addEventListener("load", () => console.log("load"));
addEventListener("beforeunload", () => console.log("beforeunload"));
addEventListener("unload", () => console.log("unload"));
console.log("main");
setTimeout(() => console.log("timer"), 5);
