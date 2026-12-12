// Minimal direct trigger of the same dero_core callsite path (no Deno.serve/fetch):
// Error.prepareStackTrace -> patched callsite.getFileName() -> source_mapped_call_site_info
// -> info array set_index consults Array.prototype["0"] setter (which throws),
// leaving a hole -> get_index(0).unwrap() panics.
Error.prepareStackTrace = function (error, stack) {
  console.log("prepareStackTrace stack.length=" + stack.length);
  stack[0].getFileName();
};
function x() { throw new Error("setter called"); }
Object.defineProperty(Array.prototype, "0", { get: x, set: x });
console.log("reading stack");
console.log(new Error("trigger").stack);
console.log("unreached");
