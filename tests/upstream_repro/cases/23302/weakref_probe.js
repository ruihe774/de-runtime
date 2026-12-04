// Bounded probe for denoland/deno#23302. The original repro is the external
// btakita/weakref-benchmark repo, which is not available offline and ends in a
// V8 heap-limit abort. This probe is deliberately small and capped: it churns
// WeakRef targets in batches, forces GC (--expose-gc), and stops if the heap
// grows past 64 MB, so it never approaches machine memory exhaustion.
const ROUNDS = 20;
const PER_ROUND = 20000;
const STOP_BYTES = 64 * 1024 * 1024;

if (typeof WeakRef !== "function" || typeof FinalizationRegistry !== "function") {
  console.log("WeakRef/FinalizationRegistry unavailable");
  Deno.exit(3);
}
if (typeof globalThis.gc !== "function") {
  console.log("gc() unavailable (run with --v8-flags=--expose-gc)");
  Deno.exit(4);
}

const registry = new FinalizationRegistry(() => { finalized++; });
let finalized = 0;
const refs = [];

globalThis.gc();
const base = Deno.memoryUsage().heapUsed;
let maxUsed = base;
let stopped = false;

for (let round = 0; round < ROUNDS; round++) {
  for (let i = 0; i < PER_ROUND; i++) {
    const target = { i, payload: [i, i + 1] };
    refs.push(new WeakRef(target));
    registry.register(target, i);
  }
  globalThis.gc();
  globalThis.gc();
  await new Promise((resolve) => setTimeout(resolve, 0));
  const used = Deno.memoryUsage().heapUsed;
  if (used > maxUsed) maxUsed = used;
  if (round % 5 === 4) {
    console.log(
      `round ${round + 1}: heapUsed=${(used / 1048576).toFixed(1)}MB finalized=${finalized}`,
    );
  }
  if (used > STOP_BYTES) {
    console.log(`heap exceeded 64MB at round ${round + 1}; stopping early`);
    stopped = true;
    break;
  }
}

let alive = 0;
for (const ref of refs) if (ref.deref() !== undefined) alive++;
console.log(
  `refs=${refs.length} alive=${alive} finalized=${finalized} base=${(base / 1048576).toFixed(1)}MB max=${(maxUsed / 1048576).toFixed(1)}MB stopped=${stopped}`,
);
