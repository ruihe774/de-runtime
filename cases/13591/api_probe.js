console.log("Deno.flockSync:", typeof Deno.flockSync);
console.log("Deno.flock:", typeof Deno.flock);
const f = Deno.openSync(new URL("./api_probe.txt", import.meta.url), { read: true, write: true, create: true });
console.log("FsFile proto methods:", Object.getOwnPropertyNames(Object.getPrototypeOf(f)).sort().join(","));
console.log("lockSync:", typeof f.lockSync, "lock:", typeof f.lock, "unlockSync:", typeof f.unlockSync);
f.close();
