/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// Run on a terminal by pty_run.py: plain API calls prompt for what they need.
try {
  console.log("read", Deno.readTextFileSync("/etc/hosts").length > 0);
} catch (e) {
  console.log("read", e.name);
}
console.log("again", Deno.readTextFileSync("/etc/hosts").length > 0);
