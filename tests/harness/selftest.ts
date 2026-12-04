/* eslint-disable no-console -- CLI script: stdout is its interface */
// Copyright 2018-2026 the Deno authors. MIT license.

// Self-test of the harness (main.ts + runner.ts): runs main.ts on the fixtures
// and checks its exit code, its output and, for the timeout, how long it took.
// No test server is started. Use `tests/harness/run.sh --selftest`.

const here = (() => {
  const path = decodeURIComponent(new URL(".", import.meta.url).pathname);
  return /^\/[A-Za-z]:/.test(path) ? path.slice(1) : path; // C:/x/ on Windows
})();
// A path relative to the caller's directory (main.ts runs in tests/harness).
let bin = Deno.env.get("DE_RUNTIME") ?? `${here}../../target/debug/de-runtime`;
if (bin.includes("/") && !bin.startsWith("/") && !/^[A-Za-z]:/.test(bin)) {
  bin = `${Deno.cwd()}/${bin}`;
}

interface Case {
  name: string;
  args: string[];
  code: number;
  /** Substrings the output must contain. */
  out: string[];
  /** Extra environment variables for main.ts. */
  env?: Record<string, string>;
  /** Upper bound for the run time, in seconds. */
  maxSeconds?: number;
  /** A command line no process may have once the case is over. */
  noLeftover?: string;
  /** Needs signals (SIGKILL) or Unix commands: skipped on Windows. */
  unixOnly?: boolean;
}

/** The pids of the live (not zombie) processes with this command line (`name args`). */
function running(cmdline: string): Set<string> {
  // ps works on both Linux and macOS; /proc is Linux-only.
  const { success, stdout, stderr } = new Deno.Command("ps", {
    args: ["-A", "-o", "pid=,stat=,args="],
    stdout: "piped",
    stderr: "piped",
  }).outputSync();
  if (!success) {
    throw new Error(`ps failed: ${new TextDecoder().decode(stderr)}`);
  }
  const pids = new Set<string>();
  for (const line of new TextDecoder().decode(stdout).split("\n")) {
    const match = /^\s*(\d+)\s+(\S+)\s+(.+)$/.exec(line);
    if (!match) continue;
    const [, pid, state, cmd] = match;
    // argv[0] may be a full path (`sleep` found on PATH).
    const argv = cmd.trim().split(/\s+/);
    argv[0] = argv[0].slice(argv[0].lastIndexOf("/") + 1);
    if (argv.join(" ") === cmdline && !state.startsWith("Z")) pids.add(pid);
  }
  return pids;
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
    args: [
      `--expectations=${fixture("failing.expect.json")}`,
      fixture("failing.ts"),
    ],
    code: 0,
    out: ["1 passed, 4 expected failures, 0 unexpected failures"],
  },
  {
    name: "a listed test that passes fails the run",
    args: [
      `--expectations=${fixture("stale.expect.json")}`,
      fixture("failing.ts"),
    ],
    code: 1,
    out: ["UNEXPECTED PASS passes"],
  },
  {
    name: "a flaky test may pass",
    args: [
      `--expectations=${fixture("flaky.expect.json")}`,
      fixture("flaky.ts"),
    ],
    env: { HARNESS_SELFTEST_FLAKY: "pass" },
    code: 0,
    out: [
      "1 passed, 0 expected failures, 0 unexpected failures, 0 unexpected passes, 1 flaky",
    ],
  },
  {
    name: "a flaky test may fail",
    args: [
      `--expectations=${fixture("flaky.expect.json")}`,
      fixture("flaky.ts"),
    ],
    env: { HARNESS_SELFTEST_FLAKY: "fail" },
    code: 0,
    out: [
      "flaky, failed this time: flaky one",
      "1 passed, 0 expected failures, 0 unexpected failures, 0 unexpected passes, 1 flaky",
    ],
  },
  {
    name: "a test that is not listed as flaky fails the run",
    args: [fixture("flaky.ts")],
    env: { HARNESS_SELFTEST_FLAKY: "fail" },
    code: 1,
    out: ["1 passed, 0 expected failures, 1 unexpected failures"],
  },
  {
    name: "a test named like an Object.prototype property is not taken for a listed one",
    args: [fixture("proto_name.ts")],
    code: 1,
    out: ["FAILED constructor"],
  },
  {
    name: "a flaky entry that matches no test is stale",
    args: [
      `--expectations=${fixture("flaky_stale.expect.json")}`,
      fixture("flaky.ts"),
    ],
    code: 1,
    out: ["stale expectation: tests/harness/fixtures/flaky.ts: no such test"],
  },
  {
    name: "a test cannot be both known-failing and flaky",
    args: [
      `--expectations=${fixture("flaky_both.expect.json")}`,
      fixture("flaky.ts"),
    ],
    code: 1,
    out: ['"flaky one" is listed both in "tests" and in "flaky"'],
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
    unixOnly: true,
  },
  {
    name: "an exit status that does not match the summary is incomplete",
    args: [fixture("killed_after_summary.ts")],
    code: 1,
    out: ["signal SIGKILL after the summary, expected exit code 0"],
    unixOnly: true,
  },
  {
    name: "a timeout ends the run although a grandchild holds the pipes",
    args: ["--timeout=2", fixture("grandchild_hang.ts")],
    code: 1,
    out: ["timed out after 2s in: hangs with a child holding stdout"],
    maxSeconds: 8,
    // The test's `sleep` is killed with the runner's process group.
    noLeftover: "sleep 29.517",
    unixOnly: true,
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
let skipped = 0;
for (const c of cases) {
  if (c.unixOnly && Deno.build.os === "windows") {
    skipped++;
    console.log(`skip ${c.name} (Unix only)`);
    continue;
  }
  const before = c.noLeftover ? running(c.noLeftover) : new Set();
  const start = performance.now();
  const { code, stdout, stderr } = await new Deno.Command(bin, {
    args: ["run", "-A", "main.ts", "--quiet", `--bin=${bin}`, ...c.args],
    cwd: here,
    env: c.env,
    stdout: "piped",
    stderr: "piped",
  }).output();
  const seconds = (performance.now() - start) / 1000;
  const out =
    new TextDecoder().decode(stdout) + new TextDecoder().decode(stderr);
  const problems = [];
  if (code !== c.code) problems.push(`exit code ${code}, want ${c.code}`);
  for (const s of c.out) {
    if (!out.includes(s)) problems.push(`output lacks: ${s}`);
  }
  if (c.maxSeconds && seconds > c.maxSeconds) {
    problems.push(`took ${seconds.toFixed(1)}s, want at most ${c.maxSeconds}s`);
  }
  if (c.noLeftover) {
    // New ones only (an earlier broken run may have left one). SIGKILL is
    // asynchronous: give the kernel a moment.
    const left = () => [...running(c.noLeftover)].filter((p) => !before.has(p));
    for (let i = 0; left().length && i < 20; i++) {
      await new Promise((r) => setTimeout(r, 50));
    }
    if (left().length) problems.push(`\`${c.noLeftover}\` is still running`);
  }
  if (problems.length) {
    failures++;
    console.log(`FAIL ${c.name}`);
    for (const p of problems) console.log(`     ${p}`);
    console.log(
      out
        .split("\n")
        .map((l) => `     | ${l}`)
        .join("\n"),
    );
  } else {
    console.log(`ok   ${c.name} (${seconds.toFixed(1)}s)`);
  }
}
console.log(
  `\nharness self-test: ${
    cases.length - failures - skipped
  } passed, ${failures} failed, ${skipped} skipped`,
);
Deno.exit(failures ? 1 : 0);
