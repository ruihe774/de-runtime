// Issue 26774 Linux control: open with append then lock. The reported
// os error 5 is Windows-specific (LockFileEx access mask); on Unix the same
// code path should lock successfully.
const file = await Deno.open("./foo.lock", { create: true, append: true });
try {
  await file.lock();
  console.log("lock acquired");
  await file.unlock();
  console.log("lock released");
} finally {
  file.close();
}
