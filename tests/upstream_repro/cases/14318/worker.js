// Worker that never resolves its module evaluation.
console.log("worker: module evaluating, now awaiting forever");
await new Promise(() => {});
