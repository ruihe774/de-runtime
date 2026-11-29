// Throwing from a lifecycle event must surface as an error and a non-zero exit.
const mode = Deno.args[0];
if (mode === "load") {
  addEventListener("load", () => {
    throw new Error("load boom");
  });
} else if (mode === "beforeunload") {
  addEventListener("beforeunload", () => {
    throw new Error("beforeunload boom");
  });
} else if (mode === "unload") {
  addEventListener("unload", () => {
    throw new Error("unload boom");
  });
} else {
  throw new Error(`unknown mode ${mode}`);
}
