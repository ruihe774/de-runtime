/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// The heap limit follows the system memory (as upstream), not V8's browser-tab
// default of about 1.4 GB, in the main worker and in Web Workers. V8's
// verbose GC trace reports the room left per isolate ("Memory allocator ...
// available"). Skipped on machines with too little memory to tell.
const GB = 1024 ** 3;
const total = Deno.systemMemoryInfo().total;
if (total < 12 * GB) {
  console.log(`ok (skipped: ${(total / GB).toFixed(1)} GB of memory)`);
} else {
  const script = `gc();
    const w = new Worker("data:text/javascript,gc();postMessage(0)", { type: "module" });
    w.onmessage = () => w.terminate();`;
  const out = await new Deno.Command(Deno.execPath(), {
    args: ["eval", "--v8-flags=--expose-gc,--trace-gc-verbose", script],
  }).output();
  const trace =
    new TextDecoder().decode(out.stdout) + new TextDecoder().decode(out.stderr);
  // [pid:isolate] Memory allocator, used: N KB, available: N KB
  const available = new Map();
  for (const [, isolate, kb] of trace.matchAll(
    /\[\d+:(0x[0-9a-f]+)\] Memory allocator,\s+used:\s+\d+ KB, available:\s+(\d+) KB/g,
  )) {
    available.set(isolate, Math.max(available.get(isolate) ?? 0, Number(kb)));
  }
  const small = [...available.values()].filter((kb) => kb * 1024 < 2 * GB);
  console.log(
    available.size >= 2 && small.length === 0
      ? "ok"
      : `isolates: ${available.size}, below 2 GB: ${small.join(",")} KB`,
  );
}
