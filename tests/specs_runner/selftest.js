// Copyright 2018-2026 the Deno authors. MIT license.

// Self-test of main.js: runs it on the specs in fixtures/ (no test server) and
// checks its exit code, its output and, for the timeout, how long it took.
// Run by `tests/specs_runner/run.sh --selftest` after wildcard_test.js.

const here = new URL(".", import.meta.url).pathname;
let bin = Deno.env.get("DE_RUNTIME") ?? `${here}../../target/debug/de-runtime`;
if (bin.includes("/") && !bin.startsWith("/")) bin = `${Deno.cwd()}/${bin}`;

const fixtureArgs = [
  "--no-server",
  `--specs-dir=${here}fixtures`,
  `--expectations=${here}fixtures/expectations.json`,
];
const cases = [
  {
    name: "eval and -L specs run",
    args: [...fixtureArgs, "--filter=passes"],
    code: 0,
    out: ["specs: 2 run: 2 passed"],
  },
  {
    name: "a timeout ends the step although a grandchild holds the pipe",
    args: [...fixtureArgs, "--filter=grandchild_timeout"],
    code: 1,
    out: ["FAIL grandchild_timeout", "timed out after 2s"],
    maxSeconds: 10,
  },
  {
    name: "a filter that matches no spec fails the run",
    args: [...fixtureArgs, "--filter=no-such-spec"],
    code: 1,
    out: ["no spec name contains --filter=no-such-spec"],
  },
  {
    name: "a run in which every selected spec is skipped fails",
    // run/045_proxy needs a config file: always skipped.
    args: ["--no-server", "--filter=run/045_proxy"],
    code: 1,
    out: ["specs: 0 run", "no spec ran"],
  },
  {
    name: "--jobs=0 is rejected",
    args: [...fixtureArgs, "--jobs=0"],
    code: 2,
    out: ["--jobs needs an integer >= 1, got 0"],
  },
  {
    name: "--jobs without a value is rejected",
    args: [...fixtureArgs, "--jobs"],
    code: 2,
    out: ["--jobs needs an integer >= 1, got no value"],
  },
];

let failures = 0;
for (const c of cases) {
  const start = performance.now();
  const { code, stdout, stderr } = await new Deno.Command(bin, {
    args: ["run", "-A", `${here}main.js`, `--bin=${bin}`, ...c.args],
    stdout: "piped",
    stderr: "piped",
  }).output();
  const seconds = (performance.now() - start) / 1000;
  const out = new TextDecoder().decode(stdout) + new TextDecoder().decode(stderr);
  const problems = [];
  if (code !== c.code) problems.push(`exit code ${code}, want ${c.code}`);
  for (const s of c.out) if (!out.includes(s)) problems.push(`output lacks: ${s}`);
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
console.log(`\nspecs runner self-test: ${cases.length - failures} passed, ${failures} failed`);
Deno.exit(failures ? 1 : 0);
