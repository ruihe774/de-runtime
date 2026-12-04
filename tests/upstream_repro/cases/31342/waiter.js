// Issue 31342, waiter role: start an async exclusive lock that blocks behind
// the holder, then close the file from a timer while the lock is still pending.
// The claimed defect: lock() resolves Ok even though the file was closed,
// and a later unlock() fails with BadResource.
// Usage: waiter.js <file> [closeWhileBlocked]
const path = Deno.args[0];
const closeWhileBlocked = Deno.args[1] !== "no-close";
const file = await Deno.open(path, { read: true, append: true, create: true });
let closed = false;

if (closeWhileBlocked) {
  setTimeout(() => {
    file.close();
    closed = true;
    console.log("waiter: file closed while lock pending");
  }, 1500);
}

const t0 = performance.now();
try {
  await file.lock(true);
  console.log(
    `waiter: lock resolved OK after ${Math.round(performance.now() - t0)}ms, ` +
      `closedDuringWait=${closed}`,
  );
  try {
    await file.unlock();
    console.log("waiter: unlock OK");
  } catch (e) {
    console.log(`waiter: unlock ERROR ${e?.constructor?.name}: ${e?.message}`);
  }
} catch (e) {
  console.log(
    `waiter: lock ERROR after ${Math.round(performance.now() - t0)}ms: ` +
      `${e?.constructor?.name}: ${e?.message}`,
  );
}
if (!closed) {
  try {
    file.close();
  } catch { /* already closed */ }
}
