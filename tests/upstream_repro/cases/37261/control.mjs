// Positive control for issue 37261: awaiting the dynamic import of parent
// (and therefore of its static dependency slow.mjs) first yields the default.
const first = import("./parent.mjs");
await first;
const second = `default is ${typeof (await import("./slow.mjs")).default}`;
console.log(JSON.stringify({ second }));
