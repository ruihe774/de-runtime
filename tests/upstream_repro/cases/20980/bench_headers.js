// Adapted from denoland/deno#20980: compare iterating a `Headers` with a `Map`.
// The original used the removed `Deno.bench` test runner; this keeps the same
// workload (same header count/size, same `for (const [k, v] of ...)` loop) and
// times it manually with performance.now().
function generateRandomString(length) {
  let result = "";
  for (let i = 0; i < length; i++) {
    const randomCode = Math.floor(Math.random() * (127 - 32) + 32);
    result += String.fromCharCode(randomCode);
  }
  return result;
}

function calcHeadersLength(headers) {
  let length = 0;
  for (const [k, v] of headers) {
    length += k.length + v.length + 2;
  }
  return length;
}

function calcMapLength(map) {
  let length = 0;
  for (const [k, v] of map) {
    length += k.length + v.length + 2;
  }
  return length;
}

const N = 8;
const headers = new Headers();
for (let i = 0; i < N; i++) {
  headers.set(String.fromCharCode(65 + i), generateRandomString(1024));
}
const map = new Map();
for (let i = 0; i < N; i++) {
  map.set(String.fromCharCode(65 + i), generateRandomString(1024));
}

// Sanity: both calculate the same length.
console.log(`sanity: headers=${calcHeadersLength(headers)} map=${calcMapLength(map)}`);

function time(fn, iters) {
  let sink = 0;
  const t0 = performance.now();
  for (let i = 0; i < iters; i++) sink += fn();
  const dt = performance.now() - t0;
  return { nsPerIter: (dt * 1e6) / iters, sink, dt };
}

function best(fn, iters, warmup, rounds) {
  for (let i = 0; i < warmup; i++) fn();
  let bestNs = Infinity;
  for (let r = 0; r < rounds; r++) {
    const res = time(fn, iters);
    if (res.nsPerIter < bestNs) bestNs = res.nsPerIter;
  }
  return bestNs;
}

// Iteration (the reported hotspot).
const iterIters = 20000;
const hIter = best(() => calcHeadersLength(headers), iterIters, 3000, 3);
const mIter = best(() => calcMapLength(map), iterIters, 3000, 3);
console.log(`iter headers: ${hIter.toFixed(0)} ns/iter`);
console.log(`iter map:     ${mIter.toFixed(0)} ns/iter`);
console.log(`iter ratio (headers/map): ${(hIter / mIter).toFixed(2)}x`);

// "Other ops are slow too" - single get/has.
const opIters = 100000;
const hGet = best(() => headers.get("A").length, opIters, 5000, 3);
const mGet = best(() => map.get("A").length, opIters, 5000, 3);
console.log(`get headers:  ${hGet.toFixed(0)} ns/op`);
console.log(`get map:      ${mGet.toFixed(0)} ns/op`);
console.log(`get ratio (headers/map): ${(hGet / mGet).toFixed(2)}x`);

const hHas = best(() => (headers.has("A") ? 1 : 0), opIters, 5000, 3);
const mHas = best(() => (map.has("A") ? 1 : 0), opIters, 5000, 3);
console.log(`has headers:  ${hHas.toFixed(0)} ns/op`);
console.log(`has map:      ${mHas.toFixed(0)} ns/op`);
console.log(`has ratio (headers/map): ${(hHas / mHas).toFixed(2)}x`);
