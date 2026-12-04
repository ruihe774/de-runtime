// Adapted from denoland/deno#36983 (node:fs utimesSync/statSync) to the
// retained Deno.utimeSync / Deno.statSync surface, which share the same
// ext/fs/30_fs.ts toUnixTimeFromEpoch and ext/io FsStat plumbing.
const dir = new URL("./work/", import.meta.url);
try { Deno.removeSync(dir, { recursive: true }); } catch { /* fresh */ }
Deno.mkdirSync(dir, { recursive: true });
const f = new URL("f", dir);
Deno.writeTextFileSync(f, "x");

// Requested time with sub-millisecond digits: .123456789
const T = 1700000000.123456789;
Deno.utimeSync(f, T, T);

const st = Deno.statSync(f);
console.log("statSync.mtime.getTime() =", st.mtime.getTime());
console.log("statSync.mtime ISO       =", st.mtime.toISOString());
console.log("requested seconds         =", T);
