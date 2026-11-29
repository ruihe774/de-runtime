// Copyright 2018-2026 the Deno authors. MIT license.

// Self-test of the harness (main.ts + runner.ts): runs main.ts on the fixtures
// and checks its exit code, its output and, for the timeout, how long it took.
// No test server is started. Use `tests/harness/run.sh --selftest`.

const here = new URL(".", import.meta.url).pathname;
// A path relative to the caller's directory (main.ts runs in tests/harness).
let bin = Deno.env.get("DE_RUNTIME") ?? `${here}../../target/debug/de-runtime`;
if (bin.includes("/") && !bin.startsWith("/")) bin = `${Deno.cwd()}/${bin}`;

interface Case {
  name: string;
  args: string[];
  code: number;
  /** Substrings the output must contain. */
  out: string[];
  /** Upper bound for the run time, in seconds. */
  maxSeconds?: number;
}

const fixture = (name: string) => `fixtures/${name}`;
const cases: Case[] = [
  {
    name: "every selftest_test.ts case passes",
    // The per-test `permissions` option needs the test ops.
    args: ["--flags=--enable-testing-features-do-not-use", "selftest_test.ts"],
    code: 0,
    out: ["10 passed, 0 expected failures, 0 unexpected failures"],
  },
  {
    name: "test failures are reported",
    args: [fixture("failing.ts")],
    code: 1,
    out: ["1 passed, 0 expected failures, 4 unexpected failures"],
  },
  {
    name: "listed failures are expected",
    args: [`--expectations=${fixture("failing.expect.json")}`, fixture("failing.ts")],
    code: 0,
    out: ["1 passed, 4 expected failures, 0 unexpected failures"],
  },
  {
    name: "a listed test that passes fails the run",
    args: [`--expectations=${fixture("stale.expect.json")}`, fixture("failing.ts")],
    code: 1,
    out: ["UNEXPECTED PASS passes"],
  },
  {
    name: "Deno.test.only fails the file",
    args: [fixture("only.ts")],
    code: 1,
    out: ["FAILED (file) Deno.test.only was used", "1 passed"],
  },
  {
    name: "a throwing afterAll hook fails the file",
    args: [fixture("after_all_throws.ts")],
    code: 1,
    out: ["FAILED (file) afterAll hook: Error: afterAll boom"],
  },
  {
    name: "a throwing beforeAll hook fails the file",
    args: [fixture("before_all_throws.ts")],
    code: 1,
    out: ["FAILED (file) beforeAll hook: Error: beforeAll boom"],
  },
  {
    name: "an uncaught error outside a test fails the file",
    args: [fixture("uncaught_outside.ts")],
    code: 1,
    out: ["FAILED (file) uncaught error outside a test: Error: late error"],
  },
  {
    name: "dying before the summary is incomplete",
    args: [fixture("crash_after_tests.ts")],
    code: 1,
    out: ["process ended (signal SIGKILL) without the runner's summary"],
  },
  {
    name: "an exit status that does not match the summary is incomplete",
    args: [fixture("killed_after_summary.ts")],
    code: 1,
    out: ["signal SIGKILL after the summary, expected exit code 0"],
  },
  {
    name: "a timeout ends the run although a grandchild holds the pipes",
    args: ["--timeout=2", fixture("grandchild_hang.ts")],
    code: 1,
    out: ["timed out after 2s in: hangs with a child holding stdout"],
    maxSeconds: 8,
  },
  {
    name: "a filter that matches no test fails the run",
    args: ["--filter=no-such-test", "selftest_test.ts"],
    code: 1,
    out: ["no test name contains --filter=no-such-test"],
  },
  {
    name: "--jobs=0 is rejected",
    args: ["--jobs=0", "selftest_test.ts"],
    code: 2,
    out: ["--jobs needs an integer >= 1, got 0"],
  },
  {
    name: "--jobs without a value is rejected",
    args: ["--jobs", "selftest_test.ts"],
    code: 2,
    out: ["--jobs needs an integer >= 1, got no value"],
  },
];

let failures = 0;
for (const c of cases) {
  const start = performance.now();
  const { code, stdout, stderr } = await new Deno.Command(bin, {
    args: ["run", "-A", "main.ts", "--quiet", `--bin=${bin}`, ...c.args],
    cwd: here,
    stdout: "piped",
    stderr: "piped",
  }).output();
  const seconds = (performance.now() - start) / 1000;
  const out = new TextDecoder().decode(stdout) +
    new TextDecoder().decode(stderr);
  const problems = [];
  if (code !== c.code) problems.push(`exit code ${code}, want ${c.code}`);
  for (const s of c.out) {
    if (!out.includes(s)) problems.push(`output lacks: ${s}`);
  }
  if (c.maxSeconds && seconds > c.maxSeconds) {
    problems.push(`took ${seconds.toFixed(1)}s, want at most ${c.maxSeconds}s`);
  }
  if (problems.length) {
    failures++;
    console.log(`FAIL ${c.name}`);
    for (const p of problems) console.log(`     ${p}`);
    console.log(out.split("\n").map((l) => `     | ${l}`).join("\n"));
  } else {
    console.log(`ok   ${c.name} (${seconds.toFixed(1)}s)`);
  }
}
console.log(`\nharness self-test: ${cases.length - failures} passed, ${failures} failed`);
Deno.exit(failures ? 1 : 0);
