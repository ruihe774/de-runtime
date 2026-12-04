/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// Prints the state of each permission given as `<kind>:<value>`, e.g.
// `read:/etc net:example.com`; see run.sh.
const key = {
  read: "path",
  write: "path",
  net: "host",
  env: "variable",
  run: "command",
  sys: "kind",
  import: "host",
};
const states = [];
for (const arg of Deno.args) {
  // Split at the first colon only: the value may be a Windows path (`read:C:/x`).
  const sep = arg.indexOf(":");
  const name = arg.slice(0, sep);
  const value = arg.slice(sep + 1);
  const { state } = await Deno.permissions.query({ name, [key[name]]: value });
  states.push(`${arg}=${state}`);
}
console.log(states.join(" "));
