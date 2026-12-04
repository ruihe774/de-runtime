// Issue 13591 claim 1 on Linux (control): shared flock followed by exclusive
// flock on the same fd, with no other lock holder. The issue reports this
// upgrade hangs on Windows but not on Unix. The Deno 1.18 API
// `Deno.flockSync(rid, exclusive)` is now `FsFile#lockSync(exclusive)`.
const path = new URL("./upgrade.txt", import.meta.url);
const file = Deno.openSync(path, { read: true, write: true, create: true });
console.log("opened", path.pathname);
console.log("taking shared flock");
file.lockSync(false);
console.log("shared flock acquired");
console.log("upgrading to exclusive flock");
file.lockSync(true);
console.log("exclusive flock acquired");
file.unlockSync();
console.log("unlocked");
file.close();
console.log("done");
