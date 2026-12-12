// Negative control for #27117: the identical stream setup without patching
// Object.prototype.then. Both BYOB reads must complete normally.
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
controller.enqueue(new Uint8Array(0x110).fill(0x42));

const result1 = await read1;
console.log("read1:", result1.done, result1.value.byteLength,
  result1.value[0], result1.value[result1.value.byteLength - 1]);
const result2 = await read2;
console.log("read2:", result2.done, result2.value.constructor.name,
  result2.value.byteOffset, result2.value.length,
  [...result2.value].map(String).join(","));
console.log("control: no assertion");
