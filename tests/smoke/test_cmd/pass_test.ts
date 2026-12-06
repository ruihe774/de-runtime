Deno.test("a", () => {});
Deno.test("b", async () => {
  await new Promise((resolve) => setTimeout(resolve, 1));
});
