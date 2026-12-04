// Issue 27560: Deno.watchFs() and symlinks.
// Watches one directory and prints every event as JSON. The Python driver
// creates a regular file (positive control) and a symlink pointing outside the
// watched directory (the reported case) after the watch is established.
const dir = Deno.args[0];
console.log(JSON.stringify({ ready: true, dir }));
const watcher = Deno.watchFs(dir);
for await (const event of watcher) {
  console.log(JSON.stringify({ kind: event.kind, paths: event.paths, flag: event.flag ?? null }));
}
