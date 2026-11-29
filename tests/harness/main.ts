// Copyright 2018-2026 the Deno authors. MIT license.

// Runs test files through tests/harness/runner.ts, one process per file.
//
//   de-runtime run -A tests/harness/main.ts [options] <file|dir>...
//
//   --bin=<path>      de-runtime binary (default: $DE_RUNTIME or the debug build)
//   --jobs=<n>        files run in parallel (default 4)
//   --timeout=<sec>   per-file timeout (default 120)
//   --filter=<text>   only run tests whose name contains <text>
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
//       "tests": { "tests/unit/x_test.ts": ["test name"] } } } }
// Conditional tests are skipped (reported as ignored) when the environment
// lacks the named capability (probed once; only "vsock" is known) and run
// normally, expected to pass, when it has it.
// Skipped files are not run. A listed test must fail: a listed test that
// passes, or a failure that is not listed, makes the run fail, so the list can
// only shrink as the runtime improves. The exit code is 0 only without any of
// those and without files that failed to load, timed out or crashed.

const MARKER = "#$#$#";
const root = new URL("../../", import.meta.url).pathname;

interface TestResult {
  file: string;
  name: string;
  status: "ok" | "failed" | "ignored";
  ms: number;
  error?: string;
}
interface FileResult {
  file: string;
  tests: TestResult[];
  fileError?: string;
  timedOut?: boolean;
  /** The test that was running when the process ended (hung or crashed). */
  running?: string;
  exitCode: number | null;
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
  // The ops behind the `permissions` option of Deno.test (cli/test_ops.rs).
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

// The number of `ready:` lines tests/util/server prints once it is fully up
// (TEST_SERVERS_COUNT in tests/util/server/servers/mod.rs).
const SERVER_READY_LINES = 25;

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
  else if (key === "jobs") opts.jobs = Number(value);
  else if (key === "timeout") opts.timeout = Number(value);
  else if (key === "filter") opts.filter = value;
  else if (key === "profile") opts.profile = value;
  else if (key === "server") {
    opts.server = value ?? `${root}target/debug/test_server`;
  }
  else if (key === "flags") opts.flags = value.split(",").filter(Boolean);
  else if (key === "quiet") opts.quiet = true;
  else if (key === "json") opts.json = value;
  else if (key === "expectations") opts.expectations = value;
  else if (key === "update-expectations") opts.update = true;
  else if (key === "no-skip") opts.noSkip = true;
  else throw new Error(`unknown option --${key}`);
}

if (opts.profile === "unit" && opts.expectations === undefined) {
  opts.expectations = `${root}tests/harness/expectations/unit.json`;
}
if (opts.update && !opts.expectations) {
  console.error("--update-expectations needs --expectations or --profile");
  Deno.exit(2);
}
if (opts.update && (opts.filter || targets.length > 1)) {
  console.error("--update-expectations needs a full run: no --filter, one target");
  Deno.exit(2);
}

interface Expectations {
  files: Record<string, string>;
  tests: Record<string, Record<string, string>>;
  conditional: Record<
    string,
    { reason: string; tests: Record<string, string[]> }
  >;
}
function loadExpectations(): Expectations {
  const empty: Expectations = { files: {}, tests: {}, conditional: {} };
  if (!opts.expectations) return empty;
  try {
    return { ...empty, ...JSON.parse(Deno.readTextFileSync(opts.expectations)) };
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
async function probeVsock(): Promise<boolean> {
  // Loopback (cid 1) needs the vsock_loopback kernel module, which e.g.
  // GitHub-hosted runners do not have. Probed in a child process, because
  // vsock is behind --unstable-vsock.
  const script = `
    const port = 49123;
    const listener = Deno.listen({ transport: "vsock", cid: -1, port });
    const conn = await Deno.connect({ transport: "vsock", cid: 1, port });
    conn.close();
    listener.close();
    Deno.exit(0);`;
  try {
    const { success } = await new Deno.Command(opts.bin, {
      args: ["eval", "--unstable-vsock", script],
      stdout: "null",
      stderr: "null",
      signal: AbortSignal.timeout(10_000),
    }).output();
    return success;
  } catch {
    return false;
  }
}
const probes: Record<string, () => Promise<boolean>> = { vsock: probeVsock };
// Test names to skip per file (keys relative to the repository root).
const skipByFile = new Map<string, string[]>();
for (const [cap, entry] of Object.entries(expectations.conditional)) {
  const probe = probes[cap];
  if (!probe) throw new Error(`unknown capability in expectations: ${cap}`);
  if (await probe()) continue;
  console.log(`skipping conditional tests, ${cap} unavailable: ${entry.reason}`);
  for (const [file, names] of Object.entries(entry.tests)) {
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
  const profileFlags = opts.profile === "unit"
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
  const child = new Deno.Command(opts.bin, {
    args,
    cwd: root,
    stdout: "piped",
    stderr: "piped",
    // An inherited NO_COLOR=1 changes `Deno.noColor` (tty_color_test expects it
    // unset); an empty value counts as unset.
    env: {
      NO_COLOR: "",
      DE_HARNESS_SKIP: JSON.stringify(skipByFile.get(rel(file)) ?? []),
    },
  }).spawn();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    try {
      child.kill("SIGKILL");
    } catch { /* already exited */ }
  }, opts.timeout * 1000);
  const [out, err, status] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.status,
  ]);
  clearTimeout(timer);

  const result: FileResult = {
    file,
    tests: [],
    exitCode: status.code,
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
  }
  result.stdoutNoise = noise.join("\n");
  return result;
}

// Test files are resolved against the caller's directory, but the runner
// processes always run from the repository root.
const allFiles = targets.flatMap(collect).map((f) =>
  new URL(f, `file://${Deno.cwd()}/`).pathname
);
const skipped = opts.noSkip
  ? []
  : allFiles.filter((f) => rel(f) in expectations.files);
const files = allFiles.filter((f) => !skipped.includes(f));
if (files.length === 0) {
  console.error("usage: main.ts [options] <file|dir>...");
  Deno.exit(2);
}

async function startServer(path: string): Promise<Deno.ChildProcess> {
  // Its stderr (connection errors the tests provoke on purpose) goes to a log.
  const log = await Deno.open(`${root}target/test_server.log`, {
    write: true,
    create: true,
    truncate: true,
  });
  const child = new Deno.Command(path, {
    stdout: "piped",
    stderr: "piped",
  }).spawn();
  child.stderr.pipeTo(log.writable).catch(() => {});
  const reader = child.stdout.pipeThrough(new TextDecoderStream()).getReader();
  let ready = 0;
  let pending = "";
  while (ready < SERVER_READY_LINES) {
    const { value, done } = await reader.read();
    if (done) {
      throw new Error(
        "the test server exited before it was ready " +
          "(ports in use? a stale test_server may still be running); " +
          "see target/test_server.log",
      );
    }
    pending += value;
    const lines = pending.split("\n");
    pending = lines.pop()!;
    ready += lines.filter((l) => l.startsWith("ready:")).length;
  }
  // Keep draining so the server never blocks on a full pipe.
  (async () => {
    while (!(await reader.read()).done);
  })();
  return child;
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
  /** The file did not run to the end (load error, timeout, crash). */
  incomplete?: string;
}

function judge(r: FileResult): Verdict {
  const known = expectations.tests[rel(r.file)] ?? {};
  const v: Verdict = {
    passed: 0,
    ignored: 0,
    expectedFailures: [],
    unexpectedFailures: [],
    unexpectedPasses: [],
  };
  for (const t of r.tests) {
    if (t.status === "ignored") v.ignored++;
    else if (t.status === "ok") {
      if (t.name in known) v.unexpectedPasses.push(t);
      else v.passed++;
    } else if (t.name in known) v.expectedFailures.push(t);
    else v.unexpectedFailures.push(t);
  }
  if (r.fileError) v.incomplete = `load error: ${r.fileError}`;
  else if (r.timedOut) {
    v.incomplete = `timed out after ${opts.timeout}s in: ${r.running}`;
  } else if (r.running) {
    v.incomplete = `process ended (exit ${r.exitCode}) in: ${r.running}`;
  } else if (r.tests.length === 0 && r.exitCode !== 0) {
    v.incomplete = `exit code ${r.exitCode}\n${r.stderr.slice(-2000)}`;
  }
  return v;
}

function bad(v: Verdict) {
  return v.unexpectedFailures.length > 0 || v.unexpectedPasses.length > 0 ||
    v.incomplete !== undefined;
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
  parts.push(`${v.ignored} ignored`);
  console.log(`${bad(v) ? "FAIL" : "ok  "} ${rel(r.file)} (${parts.join(", ")})`);
  if (v.incomplete) console.log(indent(v.incomplete));
  for (const w of r.warnings) console.log(indent(`warning: ${w}`));
  for (const t of v.unexpectedFailures) {
    console.log(indent(`FAILED ${t.name}\n${indent(t.error ?? "")}`));
  }
  for (const t of v.unexpectedPasses) {
    console.log(indent(
      `UNEXPECTED PASS ${t.name}\n${indent("remove it from the expectations")}`,
    ));
  }
  if (!opts.quiet) {
    // Every test result, for diffing against another implementation.
    for (const t of r.tests) console.log(indent(`${t.status} ${t.name}`));
  }
}

function indent(s: string, by = "    ") {
  return s.split("\n").map((l) => by + l).join("\n");
}

const verdicts = results.map((r) => ({ r, v: judge(r) }));
const sum = (f: (v: Verdict) => number) =>
  verdicts.reduce((n, { v }) => n + f(v), 0);

// Entries in the expectations that no longer match a test (renamed/removed).
const stale: string[] = [];
if (!opts.filter) {
  for (const { r, v } of verdicts) {
    if (v.incomplete) continue;
    const names = new Set(r.tests.map((t) => t.name));
    for (const name of Object.keys(expectations.tests[rel(r.file)] ?? {})) {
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
console.log(
  `\n${files.length} files run, ${skipped.length} skipped; ` +
    `${sum((v) => v.passed)} passed, ` +
    `${sum((v) => v.expectedFailures.length)} expected failures, ` +
    `${sum((v) => v.unexpectedFailures.length)} unexpected failures, ` +
    `${sum((v) => v.unexpectedPasses.length)} unexpected passes, ` +
    `${sum((v) => v.ignored)} ignored, ${incomplete} files incomplete`,
);
for (const entry of stale) console.log(`stale expectation: ${entry}`);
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
  for (const { r } of verdicts) {
    const old = expectations.tests[rel(r.file)] ?? {};
    const failing = r.tests.filter((t) => t.status === "failed").map((t) =>
      t.name
    );
    if (failing.length === 0) continue;
    tests[rel(r.file)] = Object.fromEntries(
      failing.map((n) => [n, old[n] ?? "TODO: triage"]),
    );
  }
  const sorted = (o: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
  Deno.writeTextFileSync(
    opts.expectations!,
    JSON.stringify(
      {
        files: sorted(expectations.files),
        tests: sorted(tests),
        conditional: expectations.conditional,
      },
      null,
      2,
    ) + "\n",
  );
  console.log(`updated ${opts.expectations}`);
  Deno.exit(0);
}

Deno.exit(
  verdicts.some(({ v }) => bad(v)) || stale.length > 0 ? 1 : 0,
);
