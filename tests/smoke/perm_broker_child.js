/* eslint-disable no-console -- smoke test: stdout is the output the parent reads */
// The process under a permission broker (see perm_broker.ts): sends signals
// and reports how each one ended.
const idle = ["eval", "setTimeout(() => {}, 60000)"];
const spawn = () => new Deno.Command(Deno.execPath(), { args: idle }).spawn();
const attempt = (pid, signal) => {
  try {
    Deno.kill(pid, signal);
    return "ok";
  } catch (e) {
    return e.name;
  }
};

const first = spawn();
const result = { first: first.pid, signals: [] };
result.signals.push(attempt(first.pid, "SIGTERM"));
await first.status;
// Reaped: the pid is no longer one of our children.
result.signals.push(attempt(first.pid, "SIGTERM"));
// Not ours either; the alias is reported by its canonical name.
result.signals.push(attempt(2147483647, "SIGIOT"));
// Our own pid is never sent to the broker.
Deno.kill(Deno.pid, 0);
const second = spawn();
result.second = second.pid;
// Signal 0 has no name.
result.signals.push(attempt(second.pid, 0));
// A name that is not a signal is sent as written; the kill fails after the broker allowed it.
result.signals.push(attempt(second.pid, "SIGFOO"));
// Process groups: the caller's own (0) and every process (-1). Signal 0 only: nothing is sent.
result.signals.push(attempt(0, 0));
result.signals.push(attempt(-1, 0));
second.kill();
await second.status;
console.log(JSON.stringify(result));
