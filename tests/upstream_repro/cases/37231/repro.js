// Issue 37231: a long chain of Blob.slice() calls must not overflow the native
// stack when the blob is read (or when its parts are dropped).
// Original repro from the issue, verbatim in behavior.
let b = new Blob(["x"]);
for (let i = 0; i < 200_000; i++) b = b.slice();
console.log("built", b.size);
console.log("read", (await b.arrayBuffer()).byteLength);
