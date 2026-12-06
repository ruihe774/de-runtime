// The process under a permission broker (see perm_broker_spawn.ts): spawns
// three commands.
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
