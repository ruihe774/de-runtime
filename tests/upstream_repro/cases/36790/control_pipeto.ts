// Positive control for issue 36790: pipeTo into a sink instead of pipeThrough.
const a = new TransformStream();
a.readable.pipeTo(new WritableStream({ write() {} }));

const writer = a.writable.getWriter();
console.log("before write");
await writer.write(1);
console.log("after write");
