// Issue 35617: spawning a subprocess while an LD_*/DYLD_* environment
// variable is inherited and --allow-run is not granted produces an immediate
// hard NotCapable error instead of prompting for run access.
const cmd = new Deno.Command("true", {
  stdout: "null",
  stderr: "null",
});
try {
  const out = await cmd.output();
  console.log(`spawned ok code=${out.code}`);
} catch (error) {
  console.log(`spawn error name=${error.name}`);
  console.log(`spawn error message=${error.message}`);
}
