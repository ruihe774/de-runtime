// Issue 37172: dynamic import of a redirecting wasm URL after the target is loaded.
const base = Deno.args[0];
console.log("import target directly");
const m = await import(`${base}/mod.wasm`);
console.log("first import ok, answer=" + m.answer);
console.log("import via redirect");
const m2 = await import(`${base}/a`);
console.log("second import ok, answer=" + m2.answer);
