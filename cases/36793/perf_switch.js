// Adapted microbenchmark for issue 36793: a hot loop whose callback argument
// changes from one monomorphic function to another. Measures ns/iteration
// for each call in sequence in one process.
const N = 50_000_000;

function hot(fn, n) {
  let s = 0;
  for (let i = 0; i < n; i++) s += fn(i);
  return s;
}
function box(x) { return (x & 3) === 0 ? 1 : 0; }
function tri(x) { return (x % 7) < 3 ? 2 : 1; }

function timeIt(label, fn) {
  const t0 = performance.now();
  const s = hot(fn, N);
  const t1 = performance.now();
  const nsPer = ((t1 - t0) * 1e6) / N;
  console.log(label.padEnd(10) + (t1 - t0).toFixed(1).padStart(9) + " ms  " + nsPer.toFixed(3) + " ns/iter  checksum=" + s);
  return t1 - t0;
}

// Warm up the loop body/function once with box, then run the sequence.
hot(box, 1000);
const box1 = timeIt("box#1", box);
const box2 = timeIt("box#2", box);
const tri1 = timeIt("tri#1", tri);
const tri2 = timeIt("tri#2", tri);
console.log("RATIO tri#2/box#2 = " + (tri2 / box2).toFixed(2));
