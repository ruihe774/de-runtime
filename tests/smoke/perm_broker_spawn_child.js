// The process under a permission broker (see perm_broker_spawn.ts): spawns
// five commands, and tries one that the runtime refuses itself when the broker
// does not allow running everything (`Deno.args[0]` is "deny").
Deno.env.set("SPIKE_SET", "set at runtime");
await new Deno.Command("/bin/echo", {
  args: ["a b", "--flag", ""],
  cwd: "/",
  env: { SPIKE_EXTRA: "extra" },
}).output();
await new Deno.Command("/bin/echo", {
  clearEnv: true,
  env: { ONLY: "1" },
}).output();
await new Deno.Command("/bin/echo").output();
new Deno.Command("/bin/echo", {
  args: ["sync", "x y"],
  cwd: "/",
  env: { SPIKE_SYNC: "1" },
}).outputSync();
const process = Deno.run({
  cmd: ["/bin/echo", "run", "x y"],
  cwd: "/",
  env: { SPIKE_RUN: "1" },
  stdout: "null",
});
await process.status();
process.close();

if (Deno.args[0] === "deny") {
  // An LD_* variable is refused without a question about the program.
  try {
    await new Deno.Command("/bin/echo", {
      env: { LD_PRELOAD: "/x.so" },
    }).output();
    throw new Error("the spawn with LD_PRELOAD was not refused");
  } catch (e) {
    if (!(e instanceof Deno.errors.NotCapable)) throw e;
  }
}
