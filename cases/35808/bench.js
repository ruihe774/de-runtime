// Issue 35808: external-memory GC accounting under large ArrayBuffer churn.
// Bounded microbenchmark: allocate and immediately drop 64 KiB ArrayBuffers.
// The issue's claim is that V8's default external-memory-max-growing-factor
// (1.1) causes extra major-GC churn here, and a higher factor is much faster.
const N = Number(Deno.args[0] ?? 50000);
function bench() {
  const t0 = performance.now();
  for (let i = 0; i < N; i++) {
    const ab = new ArrayBuffer(64 * 1024);
    ab.byteLength; // keep the allocation observable
  }
  return ((performance.now() - t0) * 1e6) / N;
}
bench(); // warm-up
const runs = [bench(), bench(), bench(), bench(), bench()].sort((a, b) => a - b);
console.log(
  `ns/op median=${runs[2].toFixed(0)} all=${runs.map((x) => x.toFixed(0)).join(",")}`,
);
