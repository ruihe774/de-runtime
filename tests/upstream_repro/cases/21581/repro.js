const N = Number(Deno.args[0] ?? 1000);
const mode = Deno.args[1] ?? "unique";
if (typeof gc !== "function") {
  console.log("NO_GC_GLOBAL");
  Deno.exitCode = 2;
}
function gcNow() { for (let i = 0; i < 4; i++) gc(); }
const base = Deno.memoryUsage().heapUsed;
let last = 0;
const weak = [];
for (let i = 0; i < N; i++) {
  const spec = mode === "unique"
    ? new URL("./foo.js?i=" + i, import.meta.url).href
    : new URL("./foo.js", import.meta.url).href;
  const m = await import(spec);
  if (m.x !== 1) throw new Error("bad module");
  if (i % 250 === 0) weak.push(new WeakRef(m));
  last = i;
}
const afterImports = Deno.memoryUsage().heapUsed;
gcNow();
const afterGc = Deno.memoryUsage().heapUsed;
const alive = weak.filter((w) => w.deref() !== undefined).length;
console.log(JSON.stringify({
  mode,
  imports: last + 1,
  base,
  afterImports,
  afterGc,
  growth: afterGc - base,
  growthPerImport: Math.round((afterGc - base) / (last + 1)),
  weakRefs: weak.length,
  weakAlive: alive,
}));
