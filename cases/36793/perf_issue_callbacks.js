// Faithful miniaturization of issue 36793's callback pair (sinc/lanczos3 vs box).
// Usage: de-runtime run perf_issue_callbacks.js "box box lanczos lanczos"
const N = Number(Deno.args[1] ?? 20_000_000);
function sinc(x) { if (x === 0) return 1; x = Math.PI * x; return Math.sin(x) / x; }
function lanczos3(x) { if (-3 <= x && x < 3) return sinc(x) * sinc(x / 3); return 0; }
function box(x) { if (x > -0.5 && x <= 0.5) return 1; return 0; }
const fns = { box, lanczos3 };

function hot(fn, n) {
  let acc = 0;
  for (let i = 0; i < n; i++) {
    const x = ((i % 6000) / 1000) - 3.0; // pseudo-sampled coordinate in [-3, 2.999]
    acc += fn(x);
  }
  return acc;
}

function timeIt(label, fn) {
  const t0 = performance.now();
  const s = hot(fn, N);
  const t1 = performance.now();
  const ms = t1 - t0;
  console.log(label.padEnd(8) + ms.toFixed(1).padStart(9) + " ms  " + ((ms * 1e6) / N).toFixed(2) + " ns/iter  checksum=" + s.toFixed(2));
  return ms;
}

const seq = Deno.args[0].split(/\s+/);
hot(fns[seq[0]], 1000); // negligible warmup of the helper
const times = [];
for (let i = 0; i < seq.length; i++) times.push(timeIt(seq[i] + "#" + (i + 1), fns[seq[i]]));
console.log("TIMES_MS=" + times.map((t) => t.toFixed(1)).join(","));
