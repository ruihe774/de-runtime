Deno.test.each([
  [1, 2, 3],
  [2, 3, 5],
])("adds %d + %d = %d", (a, b, sum) => {
  if (a + b !== sum) throw new Error("wrong sum");
});
Deno.test.each([{ name: "x" }, { name: "y" }])("object $name #%#", (row) => {
  if (typeof row.name !== "string") throw new Error("no row");
});
Deno.test.ignore.each([[1]])("ignored %d", () => {
  throw new Error("must not run");
});
