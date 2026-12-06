Deno.test({
  name: "exits",
  sanitizeExit: false,
  fn() {
    Deno.exit(7);
  },
});
Deno.test("never runs", () => {});
