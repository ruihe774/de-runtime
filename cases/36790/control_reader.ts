// Positive control for issue 36790: attach a reader to the final output.
const a = new TransformStream();
const b = new TransformStream();
const out = a.readable.pipeThrough(b);
out.getReader().read();

const writer = a.writable.getWriter();
console.log("before write");
await writer.write(1);
console.log("after write");
