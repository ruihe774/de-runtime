/* eslint-disable no-console -- CLI script: stdout is its interface */
// Copyright 2018-2026 the Deno authors. MIT license.

// Runs test files through tests/harness/runner.ts, one process per file, each
// with a TMPDIR of its own that is removed afterwards.
//
//   de-runtime run -A tests/harness/main.ts [options] <file|dir>...
//
//   --bin=<path>      de-runtime binary (default: $DE_RUNTIME or the debug build)
//   --jobs=<n>        files run in parallel (default 4; an integer >= 1)
//   --timeout=<sec>   per-file timeout (default 120)
//   --filter=<text>   only run tests whose name contains <text> (the run fails
//                     if no test matches)
//   --profile=unit    runtime flags upstream's tests/unit runner used (see below)
//   --flags=<a,b,..>  extra runtime flags for every file
//   --server[=<path>] start the test server first (default: target/debug/test_server)
//   --expectations=<file>  known failures and skipped files (see below)
//   --update-expectations  rewrite the `tests` section from this run
//   --no-skip         run files the expectations skip as well
//   --quiet           only print failures
//   --json=<file>     write all results as JSON
//
// Expectations (default for --profile=unit: tests/harness/expectations/unit.json):
//   { "files": { "tests/unit/kv_test.ts": "<why>" },
//     "tests": { "tests/unit/x_test.ts": { "test name": "<why>" } },
//     "conditional": { "vsock": { "reason": "<why>",
//       "tests": { "tests/unit/x_test.ts": ["test name"] } } },
//     "flaky": { "tests/unit/x_test.ts": { "test name": "<why>" } },
//     "windows": { "files": {...}, "tests": {...},      (same shapes; merged only on Windows)
//       "skip": { "tests/unit/x_test.ts": ["test name"] } } }  (skipped only on Windows)
// Conditional tests are skipped (reported as ignored) when the environment
// lacks the named capability (probed once, with tests/harness/probe_vsock.py,
// not with the runtime under test; only "vsock" is known) and run normally,
// expected to pass, when it has it.
// A flaky test (same shape as "tests") may pass or fail: either outcome is fine
// and reported as "flaky". Use it only for tests whose result depends on timing
// or on measurements near a threshold, never to hide a deterministic failure;
// a test cannot be both in "tests" and in "flaky".
// Skipped files are not run. A listed test must fail: a listed test that
// passes, or a failure that is not listed, makes the run fail, so the list can
// only shrink as the runtime improves. A file also fails (and cannot be listed)
// when it uses `Deno.test.only`, when a beforeAll/afterAll hook throws and on
// an uncaught error outside a test. The exit code is 0 only without any of
// those, without files that failed to load, timed out or crashed (no summary
// from runner.ts, or an exit code that does not match it), and if at least one
// test ran.

import {
  fileUrlToPath,
  parseJobs,
  probeVsock,
  runWithTimeout,
  startServer,
} from "./common.js";

const MARKER = "#$#$#";
const root = fileUrlToPath(new URL("../../", import.meta.url));

interface TestResult {
  file: string;
  name: string;
  status: "ok" | "failed" | "ignored";
  ms: number;
  error?: string;
}
interface Summary {
  passed: number;
  failed: number;
  ignored: number;
  only: boolean;
  errors: number;
}
interface FileResult {
  file: string;
  tests: TestResult[];
  fileError?: string;
  timedOut?: boolean;
  /** The test that was running when the process ended (hung or crashed). */
  running?: string;
  /** Errors outside a test: failing hooks, uncaught errors between tests. */
  errors: { where: string; error: string }[];
  /** The last event of a complete run. */
  summary?: Summary;
  /** Deno.exit(code) from a test with `sanitizeExit: false`. */
  exitedWith?: number;
  exitCode: number | null;
  exitSignal: string | null;
  warnings: string[];
  stderr: string;
  stdoutNoise: string;
}

// What upstream's tests/unit/mod.rs passes to `deno test` (permissions aside:
// the runner always runs with -A and tests narrow it themselves).
const UNIT_FLAGS = [
  "--unstable-net",
  "--unstable-vsock",
  "--location=http://127.0.0.1:4545/",
  "--no-prompt",
  // The ops behind the `permissions` option of Deno.test (runtime/ops/permissions.rs).
  "--enable-testing-features-do-not-use",
];
// Per-file additions, keyed by file name.
const UNIT_FILE_FLAGS: Record<string, string[]> = {
  "worker_permissions_test.ts": ["--unstable-worker-options"],
  "worker_test.ts": ["--unstable-worker-options"],
  "umask_test.ts": ["--unstable-worker-options"],
  "websocket_test.ts": [`--cert=${root}tests/testdata/tls/RootCA.pem`],
  // TODO(upstream): fix the SNI in the certs so that this is not needed.
  "tls_sni_test.ts": ["--unsafely-ignore-certificate-errors"],
};

const opts = {
  server: undefined as string | undefined,
  profile: undefined as string | undefined,
  flags: [] as string[],
  bin: Deno.env.get("DE_RUNTIME") ?? `${root}target/debug/de-runtime`,
  jobs: 4,
  timeout: 120,
  filter: undefined as string | undefined,
  quiet: false,
  json: undefined as string | undefined,
  expectations: undefined as string | undefined,
  update: false,
  noSkip: false,
};
const targets: string[] = [];
for (const arg of Deno.args) {
  const m = arg.match(/^--([a-z-]+)(?:=(.*))?$/);
  if (!m) {
    targets.push(arg);
    continue;
  }
  const [, key, value] = m;
  if (key === "bin") opts.bin = value;
  else if (key === "jobs") {
    const { jobs, error } = parseJobs(value);
    if (error) usage(error);
    opts.jobs = jobs;
  } else if (key === "timeout") {
    opts.timeout = Number(value);
    if (!(opts.timeout > 0)) usage(`--timeout needs a number of seconds > 0`);
  } else if (key === "filter") opts.filter = value;
  else if (key === "profile") opts.profile = value;
  else if (key === "server") {
    opts.server = value ?? `${root}target/debug/test_server`;
  } else if (key === "flags") opts.flags = value.split(",").filter(Boolean);
  else if (key === "quiet") opts.quiet = true;
  else if (key === "json") opts.json = value;
  else if (key === "expectations") opts.expectations = value;
  else if (key === "update-expectations") opts.update = true;
  else if (key === "no-skip") opts.noSkip = true;
  else usage(`unknown option --${key}`);
}

function usage(message: string): never {
  console.error(`${message}\nusage: main.ts [options] <file|dir>...`);
  Deno.exit(2);
}

if (opts.profile === "unit" && opts.expectations === undefined) {
  opts.expectations = `${root}tests/harness/expectations/unit.json`;
}
if (opts.update && !opts.expectations) {
  console.error("--update-expectations needs --expectations or --profile");
  Deno.exit(2);
}
if (opts.update && (opts.filter || targets.length > 1)) {
  console.error(
    "--update-expectations needs a full run: no --filter, one target",
  );
  Deno.exit(2);
}

interface Expectations {
  files: Record<string, string>;
  tests: Record<string, Record<string, string>>;
  conditional: Record<
    string,
    { reason: string; tests: Record<string, string[]> }
  >;
  // Tests that may pass or fail (see the header comment).
  flaky: Record<string, Record<string, string>>;
  // Extra "files" and "tests" entries that only apply on Windows (merged on load there).
  windows?: {
    files?: Record<string, string>;
    tests?: Record<string, Record<string, string>>;
    // Tests that return early on Windows (`if (Deno.build.os === "windows") return;`),
    // so they pass there even though they are listed in "tests": skipped, not run.
    skip?: Record<string, string[]>;
  };
}
function loadExpectations(): Expectations {
  const empty: Expectations = {
    files: {},
    tests: {},
    conditional: {},
    flaky: {},
  };
  if (!opts.expectations) return empty;
  try {
    const loaded: Expectations = {
      ...empty,
      ...JSON.parse(Deno.readTextFileSync(opts.expectations)),
    };
    for (const [file, names] of Object.entries(loaded.flaky)) {
      for (const name of Object.keys(names)) {
        const windowsTests = loaded.windows?.tests?.[file] ?? {};
        if (
          Object.hasOwn(loaded.tests[file] ?? {}, name) ||
          Object.hasOwn(windowsTests, name)
        ) {
          throw new Error(
            `${file}: "${name}" is listed both in "tests" and in "flaky"`,
          );
        }
      }
    }
    if (Deno.build.os !== "windows" || !loaded.windows) return loaded;
    if (opts.update) {
      console.error(
        '--update-expectations would merge the "windows" entries into the common ones: run it on Linux',
      );
      Deno.exit(2);
    }
    const tests = { ...loaded.tests };
    for (const [file, known] of Object.entries(loaded.windows.tests ?? {})) {
      tests[file] = { ...tests[file], ...known };
    }
    return {
      ...loaded,
      files: { ...loaded.files, ...loaded.windows.files },
      tests,
    };
  } catch (e) {
    if (e instanceof Deno.errors.NotFound && opts.update) return empty;
    throw e;
  }
}
const expectations = loadExpectations();
// Expectation keys are paths relative to the repository root.
const rel = (file: string) =>
  file.startsWith(root) ? file.slice(root.length) : file;

// Capabilities the environment may lack (see "conditional" in the expectations).
const probes: Record<
  string,
  () => Promise<{ available: boolean; why?: string }>
> = { vsock: probeVsock };
// PATH without the directories of a real `deno`: some tests spawn `deno` (command_test.ts's
// commandWindowsRawArguments runs `deno --version`), which must behave the same whether or not
// one is installed on the machine. It is not there on CI; without this, it is on a developer's.
const pathWithoutDeno = (() => {
  const delimiter = Deno.build.os === "windows" ? ";" : ":";
  const exe = Deno.build.os === "windows" ? "deno.exe" : "deno";
  return (Deno.env.get("PATH") ?? "")
    .split(delimiter)
    .filter((dir) => {
      if (!dir) return true;
      try {
        Deno.statSync(`${dir}/${exe}`);
        return false;
      } catch {
        return true;
      }
    })
    .join(delimiter);
})();
// Test names to skip per file (keys relative to the repository root).
const skipByFile = new Map<string, string[]>();
for (const [cap, entry] of Object.entries(expectations.conditional)) {
  const probe = probes[cap];
  if (!probe) throw new Error(`unknown capability in expectations: ${cap}`);
  const { available, why } = await probe();
  if (available) continue;
  console.log(
    `skipping conditional tests, ${cap} unavailable (${why}): ${entry.reason}`,
  );
  for (const [file, names] of Object.entries(entry.tests)) {
    skipByFile.set(file, [...(skipByFile.get(file) ?? []), ...names]);
  }
}

if (Deno.build.os === "windows") {
  for (const [file, names] of Object.entries(
    expectations.windows?.skip ?? {},
  )) {
    skipByFile.set(file, [...(skipByFile.get(file) ?? []), ...names]);
  }
}

function collect(target: string): string[] {
  const stat = Deno.statSync(target);
  if (!stat.isDirectory) return [target];
  const files: string[] = [];
  for (const entry of Deno.readDirSync(target)) {
    const path = `${target.replace(/\/$/, "")}/${entry.name}`;
    if (entry.isDirectory) files.push(...collect(path));
    else if (entry.name.endsWith("_test.ts")) files.push(path);
  }
  return files.sort();
}

async function runFile(file: string): Promise<FileResult> {
  const base = file.slice(file.lastIndexOf("/") + 1);
  const profileFlags =
    opts.profile === "unit"
      ? [...UNIT_FLAGS, ...(UNIT_FILE_FLAGS[base] ?? [])]
      : [];
  const args = [
    "run",
    "-A",
    ...profileFlags,
    ...opts.flags,
    `--import-map=${root}import_map.json`,
    `${root}tests/harness/runner.ts`,
    file,
  ];
  if (opts.filter) args.push(`--filter=${opts.filter}`);
  // The file's temporary files go to a directory of its own, removed when it
  // is done: some tests never remove theirs (worker_test.ts leaves two copies
  // of the binary, ~700 MB each in a debug build, per run). On macOS it goes
  // under /tmp: the default TMPDIR (/var/folders/xx/<28 chars>/T/) plus this
  // directory and a test's own temp directory leaves Unix socket paths too
  // long for sun_path (103 bytes) once realPath adds /private
  // (fetchUnixSocket, fetchUnixProxyScopedAllowNetGrantsAccess).
  const tmp = Deno.makeTempDirSync({
    prefix: "de_harness_",
    dir: Deno.build.os === "darwin" ? "/tmp" : undefined,
  });
  // On a timeout the runner's whole process group is killed, so that a
  // process a test started cannot keep the output pipes (and the wait) open.
  const {
    stdout: out,
    stderr: err,
    status,
    timedOut,
  } = await runWithTimeout(
    opts.bin,
    {
      args,
      cwd: root,
      stdin: "inherit",
      stdout: "piped",
      stderr: "piped",
      // An inherited NO_COLOR=1 changes `Deno.noColor` (tty_color_test expects
      // it unset); an empty value counts as unset.
      env: {
        NO_COLOR: "",
        PATH: pathWithoutDeno,
        DE_HARNESS_SKIP: JSON.stringify(skipByFile.get(rel(file)) ?? []),
        TMPDIR: tmp,
      },
    },
    opts.timeout * 1000,
  ).finally(() => {
    try {
      Deno.removeSync(tmp, { recursive: true });
    } catch (e) {
      console.error(`warning: could not remove ${tmp}: ${e}`);
    }
  });

  const result: FileResult = {
    file,
    tests: [],
    errors: [],
    exitCode: status.code,
    exitSignal: status.signal,
    warnings: [],
    stderr: err,
    stdoutNoise: "",
    timedOut,
  };
  const noise: string[] = [];
  for (const line of out.split("\n")) {
    if (!line.startsWith(MARKER)) {
      if (line) noise.push(line);
      continue;
    }
    const ev = JSON.parse(line.slice(MARKER.length));
    if (ev.type === "start") result.running = ev.name;
    else if (ev.type === "test") {
      result.running = undefined;
      result.tests.push({
        file,
        name: ev.name,
        status: ev.status,
        ms: ev.ms,
        error: ev.error,
      });
    } else if (ev.type === "file-error") result.fileError = ev.error;
    else if (ev.type === "warning") result.warnings.push(ev.message);
    else if (ev.type === "error") {
      result.errors.push({ where: ev.where, error: ev.error });
    } else if (ev.type === "exit") result.exitedWith = ev.code;
    else if (ev.type === "summary") result.summary = ev;
  }
  result.stdoutNoise = noise.join("\n");
  return result;
}

// Test files are resolved against the caller's directory, but the runner
// processes always run from the repository root.
const cwd = Deno.cwd().replaceAll("\\", "/");
const cwdUrl = `file://${cwd.startsWith("/") ? "" : "/"}${cwd}/`;
const allFiles = targets
  .flatMap(collect)
  .map((f) => fileUrlToPath(new URL(f, cwdUrl)));
const skipped = opts.noSkip
  ? []
  : allFiles.filter((f) => rel(f) in expectations.files);
const files = allFiles.filter((f) => !skipped.includes(f));
if (allFiles.length === 0) usage("no test files given");
if (files.length === 0) {
  usage(
    `nothing to run: the expectations skip all ${allFiles.length} files ` +
      `(--no-skip runs them)`,
  );
}

let server: Deno.ChildProcess | undefined;
if (opts.server) {
  try {
    server = await startServer(opts.server);
  } catch (e) {
    console.error(`could not start ${opts.server}: ${e}`);
    console.error("build it with: cargo build -p test_server");
    Deno.exit(2);
  }
}

const results: FileResult[] = [];
let next = 0;
try {
  await Promise.all(
    Array.from({ length: Math.min(opts.jobs, files.length) }, async () => {
      while (next < files.length) {
        const file = files[next++];
        const r = await runFile(file);
        results.push(r);
        report(r);
      }
    }),
  );
} finally {
  server?.kill("SIGKILL");
}

// What one file's results mean against the expectations.
interface Verdict {
  passed: number;
  ignored: number;
  expectedFailures: TestResult[];
  unexpectedFailures: TestResult[];
  unexpectedPasses: TestResult[];
  /** Listed as flaky: either outcome is accepted. */
  flaky: TestResult[];
  /** Failures of the file as a whole (not listable in the expectations). */
  fileFailures: string[];
  /** The file did not run to the end (load error, timeout, crash). */
  incomplete?: string;
}

function judge(r: FileResult): Verdict {
  const known = expectations.tests[rel(r.file)] ?? {};
  const flaky = expectations.flaky[rel(r.file)] ?? {};
  const v: Verdict = {
    passed: 0,
    ignored: 0,
    expectedFailures: [],
    unexpectedFailures: [],
    unexpectedPasses: [],
    flaky: [],
    fileFailures: [],
  };
  for (const t of r.tests) {
    if (t.status === "ignored") v.ignored++;
    else if (Object.hasOwn(flaky, t.name)) v.flaky.push(t);
    else if (t.status === "ok") {
      if (Object.hasOwn(known, t.name)) v.unexpectedPasses.push(t);
      else v.passed++;
    } else if (Object.hasOwn(known, t.name)) v.expectedFailures.push(t);
    else v.unexpectedFailures.push(t);
  }
  for (const e of r.errors) v.fileFailures.push(`${e.where}: ${e.error}`);
  const exit = r.exitSignal
    ? `signal ${r.exitSignal}`
    : `exit code ${r.exitCode}`;
  const stderrTail = r.stderr.trim()
    ? `\nstderr (end):\n${r.stderr.slice(-2000)}`
    : "";
  if (r.fileError) v.incomplete = `load error: ${r.fileError}`;
  else if (r.timedOut) {
    v.incomplete = `timed out after ${opts.timeout}s in: ${
      r.running ?? "(no test running)"
    }`;
  } else if (r.exitedWith !== undefined) {
    v.incomplete =
      `Deno.exit(${r.exitedWith}) in a test with ` +
      `sanitizeExit: false ended the run in: ${r.running}`;
  } else if (r.running) {
    v.incomplete = `process ended (${exit}) in: ${r.running}${stderrTail}`;
  } else if (!r.summary) {
    // A crash or an exit after the last test (in an afterAll hook, say).
    v.incomplete =
      `process ended (${exit}) without the runner's summary` + stderrTail;
  } else {
    const s = r.summary;
    if (s.only) {
      v.fileFailures.push(
        "Deno.test.only was used: the run fails, as `deno test` does, so " +
          "that a focused test is not committed",
      );
    }
    const want = s.failed > 0 || s.only || s.errors > 0 ? 1 : 0;
    const counted = s.passed + s.failed + s.ignored;
    if (r.exitCode !== want) {
      v.incomplete =
        `${exit} after the summary, expected exit code ${want}` + stderrTail;
    } else if (counted !== r.tests.length || s.errors !== r.errors.length) {
      v.incomplete =
        `the summary counts ${counted} tests and ${s.errors} ` +
        `errors, but ${r.tests.length} and ${r.errors.length} were reported`;
    }
  }
  return v;
}

function bad(v: Verdict) {
  return (
    v.unexpectedFailures.length > 0 ||
    v.unexpectedPasses.length > 0 ||
    v.fileFailures.length > 0 ||
    v.incomplete !== undefined
  );
}

function report(r: FileResult) {
  const v = judge(r);
  const parts = [`${v.passed} passed`];
  if (v.expectedFailures.length) {
    parts.push(`${v.expectedFailures.length} expected failures`);
  }
  if (v.unexpectedFailures.length) {
    parts.push(`${v.unexpectedFailures.length} FAILED`);
  }
  if (v.unexpectedPasses.length) {
    parts.push(`${v.unexpectedPasses.length} UNEXPECTED PASSES`);
  }
  if (v.flaky.length) parts.push(`${v.flaky.length} flaky`);
  parts.push(`${v.ignored} ignored`);
  console.log(
    `${bad(v) ? "FAIL" : "ok  "} ${rel(r.file)} (${parts.join(", ")})`,
  );
  if (v.incomplete) console.log(indent(v.incomplete));
  for (const f of v.fileFailures) console.log(indent(`FAILED (file) ${f}`));
  for (const w of r.warnings) console.log(indent(`warning: ${w}`));
  for (const t of v.flaky) {
    if (t.status === "failed") {
      console.log(indent(`flaky, failed this time: ${t.name}`));
    }
  }
  for (const t of v.unexpectedFailures) {
    console.log(indent(`FAILED ${t.name}\n${indent(t.error ?? "")}`));
  }
  for (const t of v.unexpectedPasses) {
    console.log(
      indent(
        `UNEXPECTED PASS ${t.name}\n${indent("remove it from the expectations")}`,
      ),
    );
  }
  if (!opts.quiet) {
    // Every test result, for diffing against another implementation.
    for (const t of r.tests) console.log(indent(`${t.status} ${t.name}`));
  }
}

function indent(s: string, by = "    ") {
  return s
    .split("\n")
    .map((l) => by + l)
    .join("\n");
}

const verdicts = results.map((r) => ({ r, v: judge(r) }));
const sum = (f: (v: Verdict) => number) =>
  verdicts.reduce((n, { v }) => n + f(v), 0);

// Entries in the expectations that no longer match a test (renamed/removed).
const stale: string[] = [];
if (!opts.filter) {
  for (const { r, v } of verdicts) {
    // A file that did not run its tests says nothing about the entries.
    if (v.incomplete || v.fileFailures.length) continue;
    const names = new Set(r.tests.map((t) => t.name));
    const listed = [
      ...Object.keys(expectations.tests[rel(r.file)] ?? {}),
      ...Object.keys(expectations.flaky[rel(r.file)] ?? {}),
    ];
    for (const name of listed) {
      if (!names.has(name)) stale.push(`${rel(r.file)}: ${name}`);
    }
  }
  for (const f of Object.keys(expectations.files)) {
    try {
      Deno.statSync(`${root}${f}`);
    } catch {
      stale.push(`${f}: skipped file does not exist`);
    }
  }
}

const incomplete = verdicts.filter(({ v }) => v.incomplete).length;
const fileFailed = verdicts.filter(({ v }) => v.fileFailures.length).length;
const testsReported = results.reduce((n, r) => n + r.tests.length, 0);
console.log(
  `\n${results.length} files run, ${skipped.length} skipped; ` +
    `${sum((v) => v.passed)} passed, ` +
    `${sum((v) => v.expectedFailures.length)} expected failures, ` +
    `${sum((v) => v.unexpectedFailures.length)} unexpected failures, ` +
    `${sum((v) => v.unexpectedPasses.length)} unexpected passes, ` +
    `${sum((v) => v.flaky.length)} flaky, ` +
    `${sum((v) => v.ignored)} ignored, ${incomplete} files incomplete, ` +
    `${fileFailed} files failed outside their tests`,
);
for (const entry of stale) console.log(`stale expectation: ${entry}`);
// Nothing ran: a filter that matches no test name, or files without tests.
const nothingRan = testsReported === 0;
if (nothingRan) {
  console.log(
    opts.filter
      ? `no test name contains --filter=${opts.filter}`
      : "no tests were reported",
  );
}
console.log("note: sanitizeOps / sanitizeResources are not enforced");

if (opts.json) {
  Deno.writeTextFileSync(
    opts.json,
    JSON.stringify(
      results.sort((a, b) => a.file.localeCompare(b.file)),
      null,
      1,
    ),
  );
}

if (opts.update) {
  // Keep existing reasons; new failures get a placeholder to be triaged.
  const tests: Expectations["tests"] = {};
  for (const [file, known] of Object.entries(expectations.tests)) {
    if (!files.some((f) => rel(f) === file)) tests[file] = known;
  }
  for (const { r, v } of verdicts) {
    const old = expectations.tests[rel(r.file)] ?? {};
    const flakyHere = expectations.flaky[rel(r.file)] ?? {};
    const failing = r.tests
      .filter((t) => t.status === "failed" && !Object.hasOwn(flakyHere, t.name))
      .map((t) => t.name);
    // A file that did not run all its tests keeps its old entries.
    const keep = v.incomplete || v.fileFailures.length ? old : {};
    if (v.incomplete || v.fileFailures.length) {
      console.log(`not complete, old entries kept: ${rel(r.file)}`);
    }
    if (failing.length === 0 && !Object.keys(keep).length) continue;
    tests[rel(r.file)] = {
      ...keep,
      ...Object.fromEntries(failing.map((n) => [n, old[n] ?? "TODO: triage"])),
    };
  }
  const sorted = (o: Record<string, unknown>) =>
    Object.fromEntries(
      Object.entries(o).sort(([a], [b]) => a.localeCompare(b)),
    );
  Deno.writeTextFileSync(
    opts.expectations!,
    JSON.stringify(
      {
        files: sorted(expectations.files),
        tests: sorted(tests),
        conditional: expectations.conditional,
        ...(Object.keys(expectations.flaky).length
          ? { flaky: sorted(expectations.flaky) }
          : {}),
        ...(expectations.windows ? { windows: expectations.windows } : {}),
      },
      null,
      2,
    ) + "\n",
  );
  console.log(`updated ${opts.expectations}`);
  Deno.exit(0);
}

Deno.exit(
  verdicts.some(({ v }) => bad(v)) || stale.length > 0 || nothingRan ? 1 : 0,
);
