// Adapted from denoland/deno#32858: AbortSignal.timeout(2 ** 53 - 1) should not
// abort within a short observation window (correct behavior: clamp to a max
// delay of TIMEOUT_MAX ms, ~24.8 days, so it cannot fire here).
const start = performance.now();
let aborted = false;
const signal = AbortSignal.timeout(2 ** 53 - 1);
signal.onabort = () => {
  aborted = true;
  console.log(`abort fired after ${(performance.now() - start).toFixed(2)}ms`);
};

setTimeout(() => {
  console.log(`after 100ms: aborted=${aborted} signal.aborted=${signal.aborted}`);
  // Exit explicitly: the very long (or 1ms) timeout handle must not keep us
  // around, and we do not want to depend on unref support.
}, 100).unref?.();

// Keep the process alive for the observation window regardless of unref().
setTimeout(() => {}, 150);
