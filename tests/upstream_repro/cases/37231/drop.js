// Issue 37231, second claim: never reading the blob still aborts when the
// nested SlicedBlobPart chain is dropped at process exit.
let b = new Blob(["x"]);
for (let i = 0; i < 200_000; i++) b = b.slice();
console.log("built", b.size);
// No read: dropping the blob store at exit recurses through the chain.
