// Copyright 2018-2026 the Deno authors. MIT license.

// Fixture for the harness self-test: an uncaught error that no test is
// running for (here: during the afterAll hook) fails the file.

Deno.test("leaves a timer behind", () => {
  setTimeout(() => {
    throw new Error("late error");
  }, 20);
});

Deno.test.afterAll(async () => {
  await new Promise((resolve) => setTimeout(resolve, 200));
});
