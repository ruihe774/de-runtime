// Adapted from denoland/deno#36176. The original triggered the state with
// `deno upgrade`; this fork has no upgrade command, so the runner script
// atomically renames a fresh copy of the same binary over the path the running
// process was launched from, which is the mechanism the issue describes.
// Run as: <copied binary> run --no-prompt --allow-run execpath.ts

const before = Deno.execPath();
console.log("execPath before replace:", JSON.stringify(before));

// The runner renames the replacement over `before` shortly after startup.
await new Promise((r) => setTimeout(r, 2000));

const after = Deno.execPath();
console.log("execPath after replace: ", JSON.stringify(after));
console.log("ends with ' (deleted)':", after.endsWith(" (deleted)"));

try {
  const out = await new Deno.Command(after, { args: ["--version"] }).output();
  const stdout = new TextDecoder().decode(out.stdout).trim();
  console.log("spawn of execPath succeeded:", out.code, JSON.stringify(stdout));
} catch (e) {
  console.log("spawn of execPath failed:", e.constructor.name + ":", e.message);
  console.log("is NotFound:", e instanceof Deno.errors.NotFound);
}
