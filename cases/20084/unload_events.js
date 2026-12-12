// Issue 20084 subclaim 1: beforeunload vs unload on natural exit and Deno.exit()
globalThis.addEventListener("beforeunload", () => console.log("beforeunload"));
globalThis.addEventListener("unload", () => console.log("unload"));
console.log("start");
if (Deno.args[0] === "exit") {
  setTimeout(() => {
    console.log("calling Deno.exit()");
    Deno.exit();
  }, 1000);
  // Keep the event loop alive so only Deno.exit() can end the program.
  setTimeout(() => console.log("late timer"), 4000);
} else {
  // Natural exit: the event loop drains when this timer fires.
  setTimeout(() => console.log("finishing naturally"), 1200);
}
