/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// The runtime has at most 32 blocking threads, as upstream's: opening a FIFO
// nobody writes to blocks one, and 64 of them must not start 64 threads.
// (Linux: counts the threads in /proc/self/task.)
const dir = Deno.makeTempDirSync();
const fifos = Array.from({ length: 64 }, (_, i) => `${dir}/f${i}`);
const mk = new Deno.Command("mkfifo", { args: fifos }).outputSync();
if (mk.code !== 0) throw new Error("mkfifo failed");
const threads = () => [...Deno.readDirSync("/proc/self/task")].length;
const before = threads();
for (const fifo of fifos) Deno.open(fifo).catch(() => {});
await new Promise((resolve) => setTimeout(resolve, 1000));
const added = threads() - before;
Deno.removeSync(dir, { recursive: true });
console.log(added <= 32 ? "ok" : `${added} threads started`);
// The opens never complete; exiting must not wait for them.
Deno.exit(0);
