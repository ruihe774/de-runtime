Deno.test.only("focused", () => {
  throw new Error("not selected by --filter");
});
Deno.test("other", () => {});
