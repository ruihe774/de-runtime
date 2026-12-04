// Issue 36937, adapted from node:fs.watch (not shipped in this fork) to the
// retained shared implementation: Deno.watchFs uses the same op_fs_events_*.
//
// The old watcher is actively iterating (a poll is pending) when close() is
// called, as node:fs.watch does. Its resource Drop (which decrements the
// per-path watch count) can therefore happen after the fresh watcher is
// opened, so op_fs_events_open sees count == 1 and skips watcher.watch() for
// the recreated directory.
//
// Usage: de-runtime run --allow-read=ROOT --allow-write=ROOT repro.js ROOT MODE
//   MODE = recreate-same-tick | recreate-delay | norecreate

const root = Deno.args[0];
const mode = Deno.args[1] ?? "recreate-same-tick";
const dir = root + "/d";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  await Deno.remove(dir, { recursive: true });
} catch {
  // first run
}
Deno.mkdirSync(dir);

const old = Deno.watchFs(dir, { recursive: true });
// Consume the old watcher so a poll op is pending, like node:fs.watch.
const oldPump = (async () => {
  try {
    for await (const _ of old) {
      // ignore
    }
  } catch {
    // closed
  }
})();

await sleep(100);

if (mode !== "norecreate") {
  await Deno.remove(dir, { recursive: true });
  Deno.mkdirSync(dir);
}

old.close();
if (mode === "recreate-delay") {
  await sleep(150);
}

const events = [];
const fresh = Deno.watchFs(dir, { recursive: true });
const freshPump = (async () => {
  try {
    for await (const e of fresh) events.push(e.kind + " " + e.paths.join(","));
  } catch {
    // closed
  }
})();

await sleep(100);
Deno.writeTextFileSync(dir + "/f.txt", "x");
await sleep(400);

fresh.close();
old.close();
await Promise.allSettled([oldPump, freshPump]);

console.log(`mode=${mode} events=${events.length}`);
for (const e of events) console.log("  " + e);
console.log(events.some((e) => e.includes("f.txt")) ? "RESULT: saw f.txt" : "RESULT: no events for f.txt");
