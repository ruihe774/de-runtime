/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
import { assert, assertEquals } from "./assert.ts";

// A registered listener receives a signal raised against this process.
{
  let resolveReceived;
  const received = new Promise((resolve) => (resolveReceived = resolve));
  const listener = () => resolveReceived();
  Deno.addSignalListener("SIGUSR1", listener);
  Deno.kill(Deno.pid, "SIGUSR1");
  await received;
  Deno.removeSignalListener("SIGUSR1", listener);
}

// Unregistered listeners no longer fire; the confirmation listener proves the
// signal was delivered while the removed one did not run.
{
  let removedCalls = 0;
  const removed = () => removedCalls++;
  Deno.addSignalListener("SIGUSR2", removed);
  Deno.removeSignalListener("SIGUSR2", removed);

  let resolveReceived;
  const received = new Promise((resolve) => (resolveReceived = resolve));
  const confirmation = () => resolveReceived();
  Deno.addSignalListener("SIGUSR2", confirmation);
  Deno.kill(Deno.pid, "SIGUSR2");
  await received;
  Deno.removeSignalListener("SIGUSR2", confirmation);
  assertEquals(removedCalls, 0);
}

// Invalid signal names and non-function listeners are rejected.
{
  let error;
  try {
    Deno.addSignalListener("SIG_NOT_A_SIGNAL", () => {});
  } catch (e) {
    error = e;
  }
  assert(error instanceof TypeError, String(error));

  error = undefined;
  try {
    Deno.addSignalListener("SIGUSR1", 1);
  } catch (e) {
    error = e;
  }
  assert(error instanceof TypeError, String(error));

  error = undefined;
  try {
    Deno.kill(Deno.pid, "SIG_NOT_A_SIGNAL");
  } catch (e) {
    error = e;
  }
  assert(error instanceof TypeError, String(error));
}

// Forbidden signals cannot be bound.
{
  let error;
  try {
    Deno.addSignalListener("SIGKILL", () => {});
  } catch (e) {
    error = e;
  }
  assert(error instanceof TypeError, String(error));
}

assert(Deno.pid > 0);
console.log("ok");
