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
//   --quiet           only print failures
//   --json=<file>     write all results as JSON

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
};
const targets: string[] = [];
for (const arg of Deno.args) {
  const m = arg.match(/^--([a-z]+)(?:=(.*))?$/);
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
  else throw new Error(`unknown option --${key}`);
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
    env: { NO_COLOR: "1" },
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
const files = targets.flatMap(collect).map((f) =>
  f.startsWith("/") ? f : `${Deno.cwd()}/${f}`
);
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

function report(r: FileResult) {
  const ok = r.tests.filter((t) => t.status === "ok").length;
  const failed = r.tests.filter((t) => t.status === "failed");
  const ignored = r.tests.filter((t) => t.status === "ignored").length;
  const broken = r.fileError || r.timedOut ||
    (r.tests.length === 0 && r.exitCode !== 0);
  console.log(
    `${broken || failed.length ? "FAIL" : "ok  "} ${r.file} ` +
      `(${ok} passed, ${failed.length} failed, ${ignored} ignored)`,
  );
  if (r.fileError) console.log(indent(`load error: ${r.fileError}`));
  if (r.timedOut) {
    console.log(indent(`timed out after ${opts.timeout}s in: ${r.running}`));
  } else if (r.running) {
    console.log(indent(`process ended (exit ${r.exitCode}) in: ${r.running}`));
  }
  if (r.tests.length === 0 && r.exitCode !== 0 && !r.fileError && !r.timedOut) {
    console.log(indent(`exit code ${r.exitCode}\n${r.stderr.slice(-2000)}`));
  }
  for (const w of r.warnings) console.log(indent(`warning: ${w}`));
  for (const t of failed) {
    console.log(indent(`FAILED ${t.name}\n${indent(t.error ?? "")}`));
  }
  if (!opts.quiet) {
    // Every test result, for diffing against another implementation.
    for (const t of r.tests) console.log(indent(`${t.status} ${t.name}`));
  }
}

function indent(s: string, by = "    ") {
  return s.split("\n").map((l) => by + l).join("\n");
}

const all = results.flatMap((r) => r.tests);
const failedFiles = results.filter((r) =>
  r.fileError || r.timedOut || (r.tests.length === 0 && r.exitCode !== 0)
);
const count = (s: string) => all.filter((t) => t.status === s).length;
console.log(
  `\n${files.length} files, ${count("ok")} passed, ${count("failed")} failed, ` +
    `${count("ignored")} ignored, ${failedFiles.length} files broken\n` +
    `note: sanitizeOps / sanitizeResources are not enforced`,
);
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
Deno.exit(count("failed") > 0 || failedFiles.length > 0 ? 1 : 0);
