/* eslint-disable no-unused-vars -- the unused function is deliberate: the test checks it is reported as uncovered */
function used() {
  return 1;
}
function unused() {
  return 2;
}
used();
if (Deno.args[0] === "exit") Deno.exit(0);
