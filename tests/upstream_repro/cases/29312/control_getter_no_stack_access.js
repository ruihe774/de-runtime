// Array.prototype "0" accessor alone, without Error.prepareStackTrace/stack formatting.
function x() { let message = " - "; throw new Error(() => message); }
Object.defineProperty(Array.prototype, "0", { get: x, set: x });
const a = [1, 2, 3];
console.log("array literal ok: " + a[1]);
try { console.log("stack access:", (new Error("plain")).stack.split("\n")[0]); }
catch (e) { console.log("stack access caught: " + String(e)); }
console.log("done");
