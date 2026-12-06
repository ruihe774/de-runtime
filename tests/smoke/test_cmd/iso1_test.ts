Deno.test("changes global state and permissions", async () => {
  (globalThis as Record<string, unknown>).leaked = true;
  await Deno.permissions.revoke({ name: "read" });
});
