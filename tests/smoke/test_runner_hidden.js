/* eslint-disable no-console -- the smoke test checks this output */
// Under `run` the test runner exists but refuses to start: it would give any script the
// permission ops, which can undo a `Deno.permissions.revoke()`.
const internals = Deno[Deno.internal];
console.log("runner:", typeof internals.testRunner);
try {
  internals.testRunner(null);
  console.log("started");
} catch (e) {
  console.log("refused:", e.message);
}
console.log("Deno.test is a no-op:", Deno.test.name);
