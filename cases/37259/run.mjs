// Issue 37259: a second import() of a module still in top-level await must
// wait, even when another module's top-level await settles in between.
const slow = new URL("./slow.mjs", import.meta.url).href;
const first = import(slow);
await import(new URL("./other.mjs", import.meta.url).href);
let second;
try {
  second = `default is ${typeof (await import(slow)).default}`;
} catch (e) {
  second = `threw ${e.message}`;
}
console.log(JSON.stringify({ second, first: `default is ${typeof (await first).default}` }));
