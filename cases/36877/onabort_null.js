const signal = AbortSignal.timeout(10_000);
signal.onabort = () => {};
signal.onabort = null;
console.log("Cleared onabort, waiting for exit...");
