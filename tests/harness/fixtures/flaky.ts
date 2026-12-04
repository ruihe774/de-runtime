// Copyright 2018-2026 the Deno authors. MIT license.

// Fixture for the harness self-test: "flaky one" fails when the environment
// variable HARNESS_SELFTEST_FLAKY is "fail" and passes otherwise.

Deno.test("flaky one", () => {
  if (Deno.env.get("HARNESS_SELFTEST_FLAKY") === "fail") {
    throw new Error("flaked");
  }
});

Deno.test("passes", () => {});
