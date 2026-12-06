Deno.test("test code cannot reach the permission ops", () => {
  const ops = Object.keys(Deno[Deno.internal].core.ops);
  for (const name of ops) {
    if (name.includes("test_permissions")) {
      throw new Error(`${name} is reachable`);
    }
  }
});
