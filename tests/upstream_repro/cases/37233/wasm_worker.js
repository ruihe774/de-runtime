// denoland/deno#37233: while WebAssembly.compile's promise is being resolved,
// V8 reads `then` on the module. A getter that never returns keeps the worker
// in resolve(); terminating the isolate makes resolve() return None, and
// libs/core/runtime/bindings.rs unwraps it inside an extern "C" callback.
Object.defineProperty(WebAssembly.Module.prototype, "then", {
  get() {
    for (;;) { /* spin until terminate_execution */ }
  },
});
WebAssembly.compile(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]));
