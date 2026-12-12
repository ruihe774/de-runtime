// Issue 11731: event listeners invoked from internal JS don't get a microtask
// checkpoint between them when no user JS is on the stack.
//
// Adapted from the 2026 status update in the issue (AbortSignal.timeout
// dispatches "abort" from Deno-internal timer code). Browsers print
// listener 1 / microtask 1 / listener 2 / microtask 2.

const mode = Deno.args[0] ?? "internal";

if (mode === "internal") {
  const signal = AbortSignal.timeout(10);
  signal.addEventListener("abort", () => {
    console.log("listener 1");
    queueMicrotask(() => console.log("microtask 1"));
  });
  signal.addEventListener("abort", () => {
    console.log("listener 2");
    queueMicrotask(() => console.log("microtask 2"));
  });
  // Keep the process alive past the abort and the queued microtasks.
  setTimeout(() => console.log("done"), 50);
} else if (mode === "user-dispatch") {
  // Control: dispatchEvent called from user JS. The internal dispatch is
  // "sandwiched" between user frames, so browsers keep the canonical order:
  // foo event / bar event / foo microtask / bar microtask.
  const target = new EventTarget();
  target.addEventListener("foo", () => {
    console.log("foo event");
    queueMicrotask(() => console.log("foo microtask"));
  });
  target.addEventListener("bar", () => {
    console.log("bar event");
    queueMicrotask(() => console.log("bar microtask"));
  });
  target.dispatchEvent(new Event("foo"));
  target.dispatchEvent(new Event("bar"));
}
