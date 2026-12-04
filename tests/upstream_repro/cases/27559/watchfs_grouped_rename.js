// Issue 27559: Deno.watchFs misinterprets a grouped inotify rename event.
// Adapted from watching /dev/disk/by-id: a rename whose source disappears and
// whose destination is a symlink resolving outside the watched directory makes
// the event-path filter fail for every path, so the grouped event is reported
// as "remove" even though the destination exists.
//
// setup.sh prepares:
//   watched/.#usb-part6674a6196a4144492  -> ../outside.txt  (symlink)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dir = Deno.cwd() + "/watched";
const tmp = dir + "/.#usb-part6674a6196a4144492";
const final = dir + "/usb-part6";

const watcher = Deno.watchFs(dir, { recursive: false });
await sleep(400);
await Deno.rename(tmp, final); // inotify: MOVED_FROM tmp, MOVED_TO final

const seen = [];
const timer = setTimeout(() => watcher.close(), 2500);
for await (const event of watcher) {
  seen.push(event);
  console.log("event:", JSON.stringify({ kind: event.kind, paths: event.paths }));
}
clearTimeout(timer);

const finalExists = await Deno.lstat(final).then(() => true, () => false);
console.log("destination exists after rename:", finalExists);
const badRemove = seen.some((e) => e.kind === "remove" && e.paths.includes(final));
console.log("remove event includes the existing destination:", badRemove);
