Deno.test("test code cannot reach the runner", () => {
  const kind = typeof Deno[Deno.internal].testRunner;
  if (kind !== "undefined") throw new Error(`testRunner is a ${kind}`);
});
