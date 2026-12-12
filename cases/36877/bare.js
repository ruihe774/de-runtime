const signal = AbortSignal.timeout(10_000);
console.log("Created unrefed timeout, waiting for exit...");
