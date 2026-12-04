// Positive control: a ref'd op keeps the event loop alive so the TLA resolves.
await new Promise((resolve) => setTimeout(resolve, 10));
console.log("resolved via timer");
