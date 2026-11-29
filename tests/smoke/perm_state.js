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
  const [name, value] = arg.split(":");
  const { state } = await Deno.permissions.query({ name, [key[name]]: value });
  states.push(`${arg}=${state}`);
}
console.log(states.join(" "));
