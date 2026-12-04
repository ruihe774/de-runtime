// deno-lint-ignore-file no-console
// Port of tests/specs/permission/process_kill_self: signal 0 to our own pid is
// an aliveness check and needs no --allow-run.
Deno.kill(Deno.pid, 0);
console.log("ok");
