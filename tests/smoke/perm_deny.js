/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
const state = (
  await Deno.permissions.query({ name: "net", host: "example.com" })
).state;
console.log(state);
