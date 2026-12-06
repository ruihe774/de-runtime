let cleaned = 0;
Deno.test.beforeEach(() => {
  throw new Error("setup failed");
});
Deno.test.afterEach(() => {
  cleaned++;
});
Deno.test("does not run", () => {
  throw new Error("ran after a failed beforeEach");
});
Deno.test.afterAll(() => {
  // eslint-disable-next-line no-console -- the smoke test checks this output
  console.log("cleaned", cleaned);
});
