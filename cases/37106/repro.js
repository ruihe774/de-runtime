// Issue 37106 (retained surface): structuredClone of geometry interfaces and
// ImageData. ImageBitmap / OffscreenCanvas are removed from this fork, so they
// are only reported for availability.
const names = [
  "DOMPoint",
  "DOMPointReadOnly",
  "DOMRect",
  "DOMRectReadOnly",
  "DOMQuad",
  "DOMMatrix",
  "DOMMatrixReadOnly",
  "ImageData",
  "ImageBitmap",
  "OffscreenCanvas",
];
for (const name of names) {
  console.log("global", name + ":", typeof globalThis[name]);
}

function report(label, value, test) {
  let result;
  try {
    const clone = structuredClone(value);
    result =
      `instanceof=${test(clone)} ` +
      `proto=${Object.getPrototypeOf(clone) === Object.prototype ? "Object.prototype" : "other"} ` +
      `keys=${JSON.stringify(Object.keys(clone))} ` +
      `tag=${Object.prototype.toString.call(clone)}`;
    if (test(clone)) {
      result += ` width=${clone.width} data3=${clone.data?.[3]} x=${clone.x} w=${clone.w}`;
    }
  } catch (e) {
    result = `threw ${e.name}: ${e.message}`;
  }
  console.log(label + ":", result);
}

if (typeof DOMPoint === "function") {
  report("DOMPoint clone", new DOMPoint(1, 2, 3, 4), (v) => v instanceof DOMPoint);
  report("DOMPointReadOnly clone", new DOMPointReadOnly(1, 2, 3, 4), (v) => v instanceof DOMPointReadOnly);
}
if (typeof DOMRect === "function") {
  report("DOMRect clone", new DOMRect(1, 2, 3, 4), (v) => v instanceof DOMRect);
  report("DOMRectReadOnly clone", new DOMRectReadOnly(1, 2, 3, 4), (v) => v instanceof DOMRectReadOnly);
}
if (typeof DOMQuad === "function") {
  report("DOMQuad clone", new DOMQuad({ x: 1, y: 2 }, { x: 3, y: 4 }), (v) => v instanceof DOMQuad);
}
if (typeof DOMMatrix === "function") {
  report("DOMMatrix clone", new DOMMatrix([1, 2, 3, 4, 5, 6]), (v) => v instanceof DOMMatrix);
  report("DOMMatrixReadOnly clone", new DOMMatrixReadOnly([1, 2, 3, 4, 5, 6]), (v) => v instanceof DOMMatrixReadOnly);
}
if (typeof ImageData === "function") {
  const image = new ImageData(new Uint8ClampedArray([1, 2, 3, 255]), 1, 1);
  report("ImageData clone", image, (v) => v instanceof ImageData);
  console.log("ImageData is ImageData:", image instanceof ImageData, "width:", image.width, "data3:", image.data[3]);
}

// Nested clone behaviour, as noted by the issue.
try {
  const nested = structuredClone({ point: new DOMPoint(1, 2, 3, 4) });
  console.log("nested DOMPoint clone:", nested.point instanceof DOMPoint, JSON.stringify(nested.point));
} catch (e) {
  console.log("nested DOMPoint clone threw:", e.name + ": " + e.message);
}

// Transfer of ImageData is not required by the spec, but of ImageBitmap /
// OffscreenCanvas it is; those APIs are absent here.
if (typeof ImageData === "function") {
  const image = new ImageData(1, 1);
  try {
    const moved = structuredClone(image, { transfer: [image] });
    console.log("ImageData transfer:", moved instanceof ImageData);
  } catch (e) {
    console.log("ImageData transfer:", e.name + ": " + e.message);
  }
}
