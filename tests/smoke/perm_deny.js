// deno-lint-ignore-file no-console
const state = (
  await Deno.permissions.query({ name: "net", host: "example.com" })
).state;
console.log(state);
