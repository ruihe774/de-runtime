Deno.test("passes", () => {});
Deno.test("throws", () => {
  throw new Error("boom");
});
Deno.test({ name: "ignored", ignore: true, fn() {} });
Deno.test("failing step", async (t) => {
  await t.step("good", () => {});
  await t.step("bad", () => {
    throw new Error("step boom");
  });
});
Deno.test("exit is a failure", () => {
  Deno.exit(3);
});
