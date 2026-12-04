// Issue 35658: Deno does not call V8::EnableWebAssemblyTrapHandler, so a
// shared WebAssembly.Memory grown by another thread is reportedly not observed
// by wasm code already running in a tight loop.
//
// This is the closest retained-surface check: a worker runs a wasm function
// that loops on memory.size (a tight wasm loop); the main thread grows the
// shared memory while that loop runs. If growth is observed, spin() returns 3
// and the worker reports "done". If the running code keeps a stale memory
// size, spin() never returns and we time out.
//
// Modes (argv[1]):
//   load-during-loop  - loop on word 0, then load at byte 131072 (beyond the
//                       1-page size at function entry) after main grew to 3
//                       pages; a stale bounds-check size traps
//   load-before-loop  - positive control: same access, but memory was grown
//                       (and the flag/data written) before the function starts
//   grow-during-loop  - dense loop on memory.size, grow during the loop
//   grow-before-loop  - positive control (grow before worker starts)

import { moduleBytes } from "./wasm.js";

const mode = Deno.args[0] ?? "load-during-loop";
const mem = new WebAssembly.Memory({ initial: 1, maximum: 16, shared: true });

function growAndWrite() {
  mem.grow(2);
  const words = new Int32Array(mem.buffer);
  Atomics.store(words, 131072 / 4, 42);
  Atomics.store(words, 0, 1);
}

if (mode === "grow-before-loop") {
  mem.grow(2);
  console.log(`control: grew before loop, pages=${mem.buffer.byteLength / 65536}`);
} else if (mode === "load-before-loop") {
  growAndWrite();
  console.log(
    `control: grew and wrote before loop, pages=${mem.buffer.byteLength / 65536}`,
  );
}

const worker = new Worker(new URL("./worker.js", import.meta.url).href, {
  type: "module",
});

const outcome = await new Promise((resolve) => {
  const timer = setTimeout(() => resolve({ type: "timeout" }), 4000);
  worker.onmessage = (ev) => {
    const data = ev.data;
    if (data.type === "started") {
      console.log(`worker started, memory.size=${data.size}`);
      if (mode === "grow-during-loop" || mode === "load-during-loop") {
        setTimeout(() => {
          mem.grow(2);
          if (mode === "load-during-loop") {
            // Write the data first, then the flag the wasm loop spins on.
            const words = new Int32Array(mem.buffer);
            Atomics.store(words, 131072 / 4, 42);
            Atomics.store(words, 0, 1);
          }
          console.log(
            `main thread grew during loop, pages=${mem.buffer.byteLength / 65536}`,
          );
        }, 150);
      }
      return;
    }
    clearTimeout(timer);
    resolve(data);
  };
  worker.onerror = (ev) => {
    clearTimeout(timer);
    resolve({ type: "error", message: ev.message });
  };
  const fn = mode === "load-during-loop" || mode === "load-before-loop"
    ? "spinLoad"
    : "spin";
  worker.postMessage({ type: "init", mem, bytes: moduleBytes(), fn });
});

worker.terminate();
if (outcome.type === "timeout") {
  console.log("RESULT: spin() never observed the memory growth within 4s (stale size)");
  Deno.exit(2);
} else if (outcome.type === "done") {
  console.log(`RESULT: spin() returned ${outcome.value} after ${Math.round(outcome.ms)}ms`);
} else {
  console.log(`RESULT: ${outcome.type}: ${outcome.message}`);
  Deno.exit(3);
}
