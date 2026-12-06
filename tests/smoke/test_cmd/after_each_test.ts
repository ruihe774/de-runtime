const log: string[] = [];
Deno.test.afterEach(() => {
  log.push("first registered");
});
Deno.test.afterEach(() => {
  log.push("last registered");
});
Deno.test("fails", () => {
  throw new Error("boom");
});
Deno.test("afterEach ran after the failure, last registered first", () => {
  const want = "last registered,first registered";
  if (log.join() !== want) throw new Error(`afterEach log: ${log.join()}`);
});
