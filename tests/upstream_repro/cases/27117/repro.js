// Adapted from the WPT test added by whatwg/streams PR 1326
// (tests/wpt/suite/streams/readable-byte-streams/patched-global.any.js).
//
// The fixed algorithm fills ALL pending pull-into descriptors from the queue
// and only then commits them, so the first commit (which resolves a promise
// and synchronously invokes a patched Object.prototype.then) happens when no
// pull-into descriptor is pending and controller.byobRequest is null.
let controller;
const rs = new ReadableStream({
  type: "bytes",
  start(c) {
    controller = c;
  },
});
const reader = rs.getReader({ mode: "byob" });

const length = 0x4000;
const buffer = new ArrayBuffer(length);
const bigArray = new BigUint64Array(buffer, length - 8, 1);

const read1 = reader.read(new Uint8Array(new ArrayBuffer(0x100)));
const read2 = reader.read(bigArray);

let flag = false;
let byobRequestAtThen = "then-not-called";
Object.defineProperty(Object.prototype, "then", {
  get() {
    if (!flag) {
      flag = true;
      byobRequestAtThen = controller.byobRequest === null ? "null" : "non-null";
    }
    return undefined;
  },
  configurable: true,
});

try {
  controller.enqueue(new Uint8Array(0x110).fill(0x42));
} finally {
  delete Object.prototype.then;
}

console.log("then called synchronously during enqueue:", flag);
console.log("controller.byobRequest at then:", byobRequestAtThen);
console.log(
  "expected by fixed spec: flag=true, byobRequest=null",
);

try {
  const result1 = await read1;
  console.log(
    "read1:",
    JSON.stringify({
      done: result1.done,
      byteLength: result1.value.byteLength,
      first: result1.value[0],
      last: result1.value[result1.value.byteLength - 1],
    }),
  );
  const result2 = await read2;
  console.log(
    "read2:",
    JSON.stringify({
      ctor: result2.value.constructor.name,
      done: result2.done,
      byteOffset: result2.value.byteOffset,
      length: result2.value.length,
      contents: [...result2.value].map(String),
    }),
  );
} catch (e) {
  console.log("read error:", e.name, e.message);
}
