const self = new URL(import.meta.url);

Deno.test({
  name: "narrowed to nothing",
  permissions: { read: false },
  fn() {
    try {
      Deno.readTextFileSync(self);
    } catch (e) {
      if (e instanceof Deno.errors.NotCapable) return;
      throw e;
    }
    throw new Error("the read was allowed");
  },
});

Deno.test("restored after the test", () => {
  Deno.readTextFileSync(self);
});

Deno.test({
  name: "granted what the run has",
  permissions: { read: true },
  fn() {
    Deno.readTextFileSync(self);
  },
});

Deno.test({
  name: "inherit",
  permissions: "inherit",
  fn() {
    Deno.readTextFileSync(self);
  },
});
