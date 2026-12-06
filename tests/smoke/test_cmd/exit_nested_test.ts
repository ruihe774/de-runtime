Deno.test({
  name: "exits inside a try block",
  sanitizeExit: false,
  fn() {
    try {
      Deno.exit(5);
    } catch {
      // Not reached when the exit ends the file.
    }
    throw new Error("ran on after Deno.exit()");
  },
});
Deno.test("never runs", () => {});
