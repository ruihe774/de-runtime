Deno.test("sees none of it", async () => {
  if ((globalThis as Record<string, unknown>).leaked !== undefined) {
    throw new Error("global state leaked from the previous file");
  }
  const read = await Deno.permissions.query({ name: "read" });
  if (read.state !== "granted") {
    throw new Error("a permission change leaked from the previous file");
  }
});
