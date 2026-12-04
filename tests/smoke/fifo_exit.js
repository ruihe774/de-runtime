/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// The process must exit even though a blocking read on a FIFO is still
// pending (the runtime must not wait for blocking threads at exit).
const dir = Deno.makeTempDirSync();
const fifo = `${dir}/fifo`;
const mk = new Deno.Command("mkfifo", { args: [fifo] }).outputSync();
if (mk.code !== 0) throw new Error("mkfifo failed");
const script = `
  const file = await Deno.open(${JSON.stringify(
    fifo,
  )}, { read: true, write: true });
  const reader = file.readable.getReader();
  const reading = reader.read();
  await new Promise((r) => setTimeout(r, 50));
  await reader.cancel();
  await reading;
`;
const out = await new Deno.Command(Deno.execPath(), {
  args: ["eval", script],
  signal: AbortSignal.timeout(10_000),
}).output();
Deno.removeSync(dir, { recursive: true });
console.log(out.signal === null ? `exited ${out.code}` : "hung");
