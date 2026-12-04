const signal = AbortSignal.timeout(10_000);
const handler = () => {};
signal.addEventListener("abort", handler);
signal.removeEventListener("abort", handler);
console.log("addEventListener/removeEventListener, waiting for exit...");
