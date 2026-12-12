// Issue 36790: writer.write() never resolves after pipeThrough() into a
// second TransformStream when nothing reads the final output.
const a = new TransformStream();
const b = new TransformStream();
a.readable.pipeThrough(b); // note: return value ignored, no reader attached

const writer = a.writable.getWriter();
console.log("before write");
await writer.write(1);
console.log("after write");
