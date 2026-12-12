// Adapted for Deno 2 (no `window` global): register on globalThis.
await new Promise((resolve) => {
  globalThis.onbeforeunload = resolve;
});
console.log("resolved via beforeunload");
