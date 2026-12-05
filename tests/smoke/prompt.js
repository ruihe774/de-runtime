/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// Run on a terminal by pty_run.py (the prompts need one): asks for a few
// permissions with `Deno.permissions.request()`, reports the answers.
const out = [];
for (const desc of [
  { name: "read", path: "/etc" },
  { name: "env", variable: "HOME" },
  { name: "env", variable: "PATH" },
]) {
  out.push(`${desc.name}=${(await Deno.permissions.request(desc)).state}`);
}
console.log(out.join(" "));
try {
  Deno.readTextFileSync("/etc/hosts");
  console.log("read ok");
} catch (e) {
  console.log("read", e.name);
}
