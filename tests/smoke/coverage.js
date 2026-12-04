// deno-lint-ignore-file no-unused-vars
function used() {
  return 1;
}
function unused() {
  return 2;
}
used();
if (Deno.args[0] === "exit") Deno.exit(0);
