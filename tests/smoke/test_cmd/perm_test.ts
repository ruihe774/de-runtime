Deno.test("reads a file", () => {
  Deno.readTextFileSync(new URL(import.meta.url));
});
