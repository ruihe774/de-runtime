// Issue 37261, reproduction from the issue body.
// A module still in its top-level await as a static dependency of another
// dynamic import is handed out before evaluation finishes.
const first = import("./parent.mjs");
await new Promise((r) => setTimeout(r, 10));
let second;
try {
  second = `default is ${typeof (await import("./slow.mjs")).default}`;
} catch (e) {
  second = `threw ${e.message}`;
}
await first;
console.log(JSON.stringify({ second }));
