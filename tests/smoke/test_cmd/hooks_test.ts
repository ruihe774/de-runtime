const log: string[] = [];
Deno.test.beforeAll(() => {
  log.push("beforeAll");
});
Deno.test.beforeEach(() => {
  log.push("beforeEach");
});
Deno.test.afterEach(() => {
  log.push("afterEach");
});
Deno.test.afterAll(() => {
  // eslint-disable-next-line no-console -- the smoke test checks this output
  console.log("afterAll", log.join(","));
});
Deno.test("skipped by only", () => {});
Deno.test.only("focused", () => {});
