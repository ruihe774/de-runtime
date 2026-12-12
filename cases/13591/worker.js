const path = new URL("./locked.txt", import.meta.url);
console.log("worker: opening lock file");
const file = Deno.openSync(path, { read: true });
console.log("worker: file opened, acquiring exclusive flock (blocking)");
file.lockSync(true);
console.log("worker: exclusive flock acquired (expected only after holder releases)");
file.unlockSync();
file.close();
