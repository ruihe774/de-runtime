/* eslint-disable no-console -- CLI script: stdout is its interface */
// Copyright 2018-2026 the Deno authors. MIT license.

// Runs the part of upstream's `tests/specs` (vendored by tests/util/vendor_specs.py)
// that applies to this runtime. See tests/specs_runner/README.md; use run.sh.
//
//   --filter=<substr>      only tests whose name contains it (repeatable: all must match);
//                          the run fails if no spec matches
//   --jobs=<n>             parallel tests (default: cpu count, max 8; an integer >= 1)
//   --bin=<path>           runtime under test (default: $DE_RUNTIME or target/debug/de-runtime)
//   --server[=<path>]      start test_server first (default: target/debug/test_server);
//                          --no-server to skip it (default: start it)
//   --skips                list every skipped test with its reason
//   --show-known           also print the output diff of the known failures
//   --update-expectations  rewrite expectations.json from this run (needs a full run)
//   --specs-dir=<dir>      run the specs under <dir> instead of tests/specs/{run,permission,...}
//   --expectations=<file>  instead of tests/specs_runner/expectations.json (used by selftest.js)
//
// A spec is skipped automatically ("unsupported flag or feature: ...") unless
// its command is `run`/`eval` with flags cli/flags.rs accepts, and the spec directory has
// no npm:/jsr:/node: specifiers or config files. Specs that are run but fail must be
// listed in expectations.json with a reason; the run fails on a new failure, on a
// listed test that now passes (unless its reason starts with "flaky") and when no
// spec ran at all.
import { wildcardMatch } from "./wildcard.js";
import {
  parseJobs,
  probeVsock,
  runWithTimeout,
  startServer,
} from "../harness/common.js";

const root = new URL("../../", import.meta.url).pathname;
const DIRS = ["run", "permission", "worker", "serve", "cert"];
const SKIP = "unsupported flag or feature";

const opts = {
  bin: Deno.env.get("DE_RUNTIME") ?? `${root}target/debug/de-runtime`,
  jobs: Math.min(navigator.hardwareConcurrency || 4, 8),
  filters: [],
  server: `${root}target/debug/test_server`,
  skips: false,
  showKnown: false,
  update: false,
  specsDir: undefined,
  expectations: new URL("./expectations.json", import.meta.url).pathname,
};
for (const arg of Deno.args) {
  const m = arg.match(/^--([a-z-]+)(?:=(.*))?$/);
  if (!m) usage(`unexpected argument ${arg}`);
  const [, key, value] = m;
  if (key === "bin") opts.bin = value;
  else if (key === "jobs") {
    const { jobs, error } = parseJobs(value);
    if (error) usage(error);
    opts.jobs = jobs;
  } else if (key === "filter") opts.filters.push(value);
  else if (key === "server") opts.server = value ?? opts.server;
  else if (key === "no-server") opts.server = undefined;
  else if (key === "skips") opts.skips = true;
  else if (key === "show-known") opts.showKnown = true;
  else if (key === "update-expectations") opts.update = true;
  else if (key === "specs-dir" && value) opts.specsDir = value;
  else if (key === "expectations" && value) opts.expectations = value;
  else usage(`unknown option ${arg}`);
}
if (opts.update && opts.filters.length) {
  usage("--update-expectations needs a full run (no --filter)");
}
const absolute = (p) => (p.startsWith("/") ? p : `${Deno.cwd()}/${p}`);
opts.bin = absolute(opts.bin);
// Test names are paths relative to specsRoot.
const specsRoot = opts.specsDir
  ? `${absolute(opts.specsDir).replace(/\/$/, "")}/`
  : `${root}tests/specs/`;
const expectationsPath = absolute(opts.expectations);

function usage(msg) {
  console.error(
    `${msg}\nusage: main.js [--filter=x] [--jobs=n] [--bin=p] [--no-server] [--skips] [--update-expectations]`,
  );
  Deno.exit(2);
}

// ---------------------------------------------------------------- JSONC

// JSON with comments and trailing commas.
function parseJsonc(text) {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j;
    } else if (c === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      out += "\n";
    } else if (c === "/" && text[i + 1] === "*") {
      i = text.indexOf("*/", i + 2) + 1;
    } else out += c;
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1"));
}

// ----------------------------------------------------------- collection

// One `Test` per `__test__.jsonc` (or per entry of its `tests`), as in the Rust runner:
// { name, dir, meta: { tempDir, cwd, envs, timeout, ... , steps: [step] } }
// where step = { args, cwd, if, commandName, envs, input, output, exitCode, flaky }.
function collect() {
  const tests = [];
  const walk = (dir) => {
    const entries = [...Deno.readDirSync(dir)].sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    if (entries.some((e) => e.name === "__test__.jsonc")) {
      const spec = parseJsonc(Deno.readTextFileSync(`${dir}/__test__.jsonc`));
      const name = dir.slice(specsRoot.length).replace(/\/$/, "");
      if (spec.tests) {
        const inherit = [
          "tempDir",
          "cwd",
          "base",
          "timeout",
          "ignore",
          "variants",
        ];
        for (const [child, data] of Object.entries(spec.tests)) {
          const merged = { ...data };
          for (const k of inherit) {
            if (spec[k] !== undefined && merged[k] === undefined) {
              merged[k] = spec[k];
            }
          }
          merged.envs = { ...spec.envs, ...data.envs };
          tests.push(makeTest(`${name}::${child}`, dir, merged));
        }
      } else tests.push(makeTest(name, dir, spec));
    }
    for (const e of entries) if (e.isDirectory) walk(`${dir}/${e.name}`);
  };
  if (opts.specsDir) walk(specsRoot.replace(/\/$/, ""));
  else for (const d of DIRS) walk(`${specsRoot}${d}`);
  return tests;
}

// Single-step form -> steps form.
function makeTest(name, dir, spec) {
  const stepKeys = [
    "args",
    "cwd",
    "if",
    "commandName",
    "envs",
    "input",
    "output",
    "exitCode",
    "flaky",
  ];
  const steps = spec.steps ?? [
    Object.fromEntries(
      stepKeys.filter((k) => k in spec).map((k) => [k, spec[k]]),
    ),
  ];
  return { name, dir, meta: { ...spec, steps } };
}

// ------------------------------------------------------- applicability

// The permission kinds cli/flags.rs accepts; `ffi` is rejected (no FFI API).
const KINDS = ["read", "write", "net", "env", "run", "sys", "import"];
// `--unstable-*` features whose implementation this runtime removed: cli/flags.rs rejects
// them (runtime/features/data.rs still lists them), so their specs are skipped.
const REMOVED_UNSTABLE = new Set([
  "bare-node-builtins",
  "bundle",
  "byonm",
  "cron",
  "detect-cjs",
  "ffi",
  "kv",
  "lockfile-v5",
  "node-globals",
  "npm-lazy-caching",
  "otel",
  "sloppy-imports",
  "tsgo",
  "webgpu",
]);
const NOOP_FLAGS = new Set([
  "--no-prompt",
  "--no-lock",
  "--no-config",
  "--no-check",
  "-q",
  "--quiet",
]);
// Flags with a value, as `--flag=value` or `--flag value` (cli/flags.rs `value()`).
const VALUE_FLAGS = [
  "--import-map",
  "--location",
  "--cert",
  "--v8-flags",
  "--seed",
  "--log-level",
  "-L",
];
// Flags with a value only as `--flag=value`: upstream's bare `--coverage` means the
// default directory, which cli/flags.rs would read as `--coverage <script>`.
const EQUALS_FLAGS = ["--coverage"];
// cli/flags.rs accepts every `--unstable-<name>` of runtime/features/data.rs.
const UNSTABLE = new Set(
  [
    ...Deno.readTextFileSync(`${root}runtime/features/data.rs`).matchAll(
      /name: "([a-z0-9-]+)"/g,
    ),
  ].map((m) => m[1]),
);

// The first problem with `argv`, or undefined if cli/flags.rs handles it.
function unsupportedArgs(argv) {
  const eval_ = argv[0] === "eval";
  if (argv[0] !== "run" && !eval_) {
    return argv[0].startsWith("-") || /\.[mc]?[jt]sx?$/.test(argv[0])
      ? "implicit `run` subcommand"
      : `subcommand ${argv[0]}`;
  }
  for (
    let i = 1;
    i < argv.length && argv[i].startsWith("-") && argv[i] !== "-";
    i++
  ) {
    const arg = argv[i];
    const [name, val] = [arg.split("=")[0], arg.includes("=")];
    if (arg === "--allow-all" || NOOP_FLAGS.has(arg)) continue;
    if (eval_ && (arg === "-p" || arg === "--print")) continue;
    const valueFlag = VALUE_FLAGS.find((f) => name === f);
    if (valueFlag) {
      if (!val) i++; // `--flag value`
      continue;
    }
    if (EQUALS_FLAGS.includes(name)) {
      if (val) continue;
      return `flag ${name} without a value`;
    }
    if (
      name === "--unsafely-ignore-certificate-errors" ||
      arg === "--enable-testing-features-do-not-use"
    )
      continue;
    if (arg === "--unsafe-proto") continue;
    if (arg.startsWith("--unstable-")) {
      const feature = arg.slice("--unstable-".length);
      if (!UNSTABLE.has(feature) || REMOVED_UNSTABLE.has(feature)) {
        return `flag ${arg}`;
      }
      continue;
    }
    const kind = (p) => name.startsWith(p) && name.slice(p.length);
    if (KINDS.includes(kind("--allow-")) || KINDS.includes(kind("--deny-"))) {
      continue;
    }
    if (["read", "env"].includes(kind("--ignore-"))) continue;
    if (/^-[ARWNESI]+(=.*)?$/.test(arg)) continue; // -A, -RW, -RNE=a,b
    return `flag ${name}`;
  }
  return undefined;
}

// `--reload` only bypasses the module cache; every spec starts with an empty one
// (DE_RUNTIME_DIR is a fresh directory), so it is dropped instead of skipping 180+ specs.
const dropped = (a) => a === "--reload" || a.startsWith("--reload=");
const stepArgv = (step) =>
  (typeof step.args === "string"
    ? step.args.split(/\s+/).filter(Boolean)
    : step.args
  ).filter((a) => !dropped(a));

const dirScans = new Map();
// Features the spec's files rely on: npm:/jsr:/node: specifiers, config files.
function scanDir(dir) {
  if (dirScans.has(dir)) return dirScans.get(dir);
  const found = { specifier: undefined, config: new Set() };
  const walk = (d) => {
    for (const e of Deno.readDirSync(d)) {
      const path = `${d}/${e.name}`;
      if (e.isDirectory) {
        if (e.name === "node_modules") found.config.add("node_modules");
        else walk(path);
      } else if (
        [
          "deno.json",
          "deno.jsonc",
          "package.json",
          "deno.lock",
          ".npmrc",
        ].includes(e.name)
      ) {
        found.config.add(e.name);
      } else if (
        !found.specifier &&
        /\.(m?[jt]sx?|json|cjs|cts|html|txt|md)$/.test(e.name) &&
        e.name !== "__test__.jsonc"
      ) {
        const m = Deno.readTextFileSync(path).match(/\b(?:npm|jsr|node):/);
        if (m) found.specifier = `${m[0]} specifier in ${e.name}`;
      }
    }
  };
  walk(dir);
  dirScans.set(dir, found);
  return found;
}

// A reason string if the test cannot run on this runtime.
function skipReason(test) {
  const { meta, dir } = test;
  for (const k of [
    "base",
    "repeat",
    "canonicalizedTempDir",
    "symlinkedTempDir",
    "variants",
  ]) {
    if (
      meta[k] !== undefined &&
      !(k === "variants" && !Object.keys(meta[k]).length)
    )
      return `field ${k}`;
  }
  let allNoConfig = true;
  for (const step of meta.steps) {
    if (step.variants && Object.keys(step.variants).length) {
      return "field variants";
    }
    if (step.commandName !== undefined && step.commandName !== "deno") {
      return `command ${step.commandName}`;
    }
    const argv = stepArgv(step);
    const bad = unsupportedArgs(argv);
    if (bad) return bad;
    allNoConfig &&= argv.includes("--no-config");
  }
  const scan = scanDir(dir);
  if (scan.specifier) return scan.specifier;
  for (const c of scan.config) {
    if (!(allNoConfig && c.startsWith("deno."))) return `config file ${c}`;
  }
  return undefined;
}

// ------------------------------------------------------------ execution

const stripAnsi = (s) =>
  // eslint-disable-next-line no-control-regex -- strips ANSI escape sequences, which are control characters by definition
  s.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07/g, "");

// The `if` conditions of upstream's tests/specs/mod.rs (`should_run`), for the host.
const { os, arch } = Deno.build;
const isCI = Deno.env.get("CI") !== undefined;
const winArm = os === "windows" && arch === "aarch64";
const macIntel = os === "darwin" && arch === "x86_64";
const IF_CONDITIONS = {
  windows: os === "windows",
  unix: os !== "windows",
  mac: os === "darwin",
  linux: os === "linux",
  notCI: !isCI,
  notMacIntel: os !== "windows" && !macIntel,
  notWindowsArm: !winArm,
  notWindowsArmOrMacIntel: !winArm && !macIntel,
  notSlowCiShard: !(
    winArm ||
    macIntel ||
    (isCI && os === "linux" && arch === "x86_64")
  ),
};

function shouldRun(cond) {
  if (cond === undefined) return true;
  if (!(cond in IF_CONDITIONS)) {
    throw new Error(`Unknown if condition: ${cond}`);
  }
  return IF_CONDITIONS[cond];
}

function copyRecursive(from, to, exclude) {
  Deno.mkdirSync(to, { recursive: true });
  for (const e of Deno.readDirSync(from)) {
    const src = `${from}/${e.name}`;
    if (exclude.has(src)) continue;
    if (e.isSymlink) {
      Deno.symlinkSync(Deno.readLinkSync(src), `${to}/${e.name}`);
    } else if (e.isDirectory) copyRecursive(src, `${to}/${e.name}`, exclude);
    else Deno.copyFileSync(src, `${to}/${e.name}`);
  }
}

async function runStep(step, test, ctx) {
  const vars = (s) =>
    s
      .replaceAll("$DENO_DIR", ctx.denoDir)
      .replaceAll("$TESTDATA", `${root}tests/testdata`)
      .replaceAll("$TESTS", `${root}tests`)
      .replaceAll("$PWD", ctx.cwd);
  const cwd = step.cwd ?? test.meta.cwd;
  const dir = cwd ? `${ctx.cwd}/${cwd}` : ctx.cwd;
  const envs = { ...test.meta.envs, ...step.envs };
  const env = {
    DENO_DIR: ctx.denoDir,
    DE_RUNTIME_DIR: ctx.denoDir,
    DENO_NO_UPDATE_CHECK: "1",
    PATH: `${opts.bin.replace(/\/[^/]*$/, "")}:${Deno.env.get("PATH") ?? ""}`,
  };
  for (const [k, v] of Object.entries(envs)) env[k] = vars(v);
  const argv = stepArgv(step).map(vars);
  const input =
    step.input === undefined
      ? undefined
      : step.input.endsWith(".in")
        ? Deno.readTextFileSync(`${test.dir}/${step.input}`)
        : step.input;
  const timeout = test.meta.timeout ?? 120;
  // One pipe for stdout and stderr, like the Rust runner, so the order is kept. On a
  // timeout the step's whole process group is killed (see runWithTimeout).
  const { stdout, status, timedOut } = await runWithTimeout(
    "sh",
    {
      args: ["-c", 'exec "$0" "$@" 2>&1', opts.bin, ...argv],
      cwd: dir,
      env,
      // Without input stdin stays open and silent (as upstream's runner does), not /dev/null:
      // its immediate EOF races with tests such as run/unref_stdin.
      stdin: "piped",
      stdout: "piped",
      stderr: "null",
    },
    timeout * 1000,
    input ?? null,
  );
  if (timedOut) {
    throw new Error(
      `timed out after ${timeout}s; output so far:\n${stripAnsi(stdout)}`,
    );
  }
  const output = stripAnsi(stdout);

  const expectedRaw = step.output.endsWith(".out")
    ? Deno.readTextFileSync(`${test.dir}/${step.output}`)
    : step.output;
  const diff = wildcardMatch(expectedRaw, output);
  if (diff !== null) {
    throw new Error(
      `output mismatch:\n${diff}\n---- actual output ----\n${output}`,
    );
  }
  const expectedCode = step.exitCode ?? 0;
  if (status.code !== expectedCode) {
    throw new Error(
      `expected exit code ${expectedCode}, got ${status.code} (signal ${status.signal})`,
    );
  }
}

// Returns undefined on success (or when ignored: "ignored"), else the error text.
async function runTest(test) {
  const { meta } = test;
  if (meta.ignore || !shouldRun(meta.if)) return "ignored";
  const tempDirs = [];
  try {
    const ctx = {
      cwd: test.dir,
      denoDir: Deno.makeTempDirSync({ prefix: "specs_deno_dir_" }),
    };
    tempDirs.push(ctx.denoDir);
    if (meta.tempDir) {
      ctx.cwd = Deno.makeTempDirSync({ prefix: "specs_cwd_" });
      tempDirs.push(ctx.cwd);
      const exclude = new Set([
        `${test.dir}/__test__.jsonc`,
        ...meta.steps.map((s) => `${test.dir}/${s.output}`),
      ]);
      copyRecursive(test.dir, ctx.cwd, exclude);
    }
    for (const step of meta.steps.filter((s) => shouldRun(s.if))) {
      for (let attempt = 1; ; attempt++) {
        try {
          await runStep(step, test, ctx);
          break;
        } catch (e) {
          if (!(step.flaky || meta.flaky) || attempt >= 3) throw e;
        }
      }
    }
    return undefined;
  } catch (e) {
    return String(e?.message ?? e);
  } finally {
    for (const d of tempDirs) Deno.removeSync(d, { recursive: true });
  }
}

// ----------------------------------------------------------------- main

const expectations = (() => {
  let text;
  try {
    text = Deno.readTextFileSync(expectationsPath);
  } catch (e) {
    // Only --update-expectations may start without the file.
    if (e instanceof Deno.errors.NotFound && opts.update) {
      return { failures: {} };
    }
    throw e;
  }
  return { failures: {}, ...JSON.parse(text) };
})();

// Capabilities the environment may lack (see "conditional" in expectations.json),
// probed independently of the runtime under test (see probeVsock).
const probes = { vsock: probeVsock };
const conditionalSkips = new Map(); // name -> reason
for (const [cap, entry] of Object.entries(expectations.conditional ?? {})) {
  if (!probes[cap]) {
    throw new Error(`unknown capability in expectations: ${cap}`);
  }
  const { available, why } = await probes[cap]();
  if (available) continue;
  for (const n of entry.tests) {
    conditionalSkips.set(n, `${cap} unavailable (${why}): ${entry.reason}`);
  }
}

const all = collect();
const selected = all.filter((t) =>
  opts.filters.every((f) => t.name.includes(f)),
);
if (selected.length === 0) {
  console.log(
    opts.filters.length
      ? `no spec name contains ${opts.filters
          .map((f) => `--filter=${f}`)
          .join(" and ")}`
      : `no specs under ${specsRoot}`,
  );
  Deno.exit(1);
}
const skipped = new Map(); // name -> reason
const runnable = [];
for (const t of selected) {
  const reason = skipReason(t);
  if (reason) skipped.set(t.name, `${SKIP}: ${reason}`);
  else if (conditionalSkips.has(t.name)) {
    skipped.set(t.name, conditionalSkips.get(t.name));
  } else runnable.push(t);
}

let server;
if (opts.server && runnable.length) {
  try {
    server = await startServer(opts.server);
  } catch (e) {
    console.error(
      `could not start ${opts.server}: ${e}\nbuild it with: cargo build -p test_server`,
    );
    Deno.exit(2);
  }
}

const passed = [],
  ignored = [],
  failed = [];
let next = 0;
try {
  await Promise.all(
    Array.from({ length: Math.min(opts.jobs, runnable.length) }, async () => {
      while (next < runnable.length) {
        const test = runnable[next++];
        const error = await runTest(test);
        if (error === "ignored") ignored.push(test.name);
        else if (error === undefined) passed.push(test.name);
        else failed.push({ name: test.name, error });
      }
    }),
  );
} finally {
  server?.kill("SIGKILL");
}

const known = expectations.failures;
const failedNames = new Set(failed.map((f) => f.name));
const unexpectedFailures = failed.filter((f) => !(f.name in known));
// A reason starting with "flaky" lets the test pass or fail.
const isFlaky = (n) => String(known[n] ?? "").startsWith("flaky");
const unexpectedPasses = passed.filter((n) => n in known && !isFlaky(n));
const stale = opts.filters.length
  ? []
  : Object.keys(known).filter((n) => !runnable.some((t) => t.name === n));
const indent = (s) =>
  s
    .split("\n")
    .map((l) => `    ${l}`)
    .join("\n");

for (const f of (opts.showKnown ? failed : unexpectedFailures).sort((a, b) =>
  a.name.localeCompare(b.name),
)) {
  console.log(
    `FAIL ${f.name}\n${indent(
      f.error.length > 3000
        ? f.error.slice(0, 3000) + "\n[TRUNCATED]"
        : f.error,
    )}`,
  );
}
for (const n of unexpectedPasses) {
  console.log(`UNEXPECTED PASS ${n}\n    remove it from expectations.json`);
}
for (const n of stale) {
  console.log(
    `STALE ${n}\n    listed in expectations.json but not a runnable spec any more`,
  );
}

const byReason = new Map();
for (const [name, reason] of skipped) {
  byReason.set(reason, [...(byReason.get(reason) ?? []), name]);
}
if (opts.skips) {
  for (const [name, reason] of [...skipped].sort()) {
    console.log(`SKIP ${name}: ${reason}`);
  }
}
console.log("\nskipped by reason (--skips lists every test):");
for (const [reason, names] of [...byReason]
  .sort((a, b) => b[1].length - a[1].length)
  .slice(0, 25)) {
  console.log(`  ${String(names.length).padStart(4)}  ${reason}`);
}
const knownFailures = failed.length - unexpectedFailures.length;
const ran = passed.length + failed.length;
console.log(
  `\nspecs: ${ran} run: ${passed.length} passed, ${knownFailures} known failures, ${unexpectedFailures.length} unexpected failures; ` +
    `${ignored.length} ignored, ${skipped.size} skipped (of ${selected.length} selected)`,
);
// Every selected spec skipped or ignored (by its `if`): nothing was tested.
if (ran === 0) console.log("no spec ran");

if (opts.update) {
  const failures = {};
  // keeps the reasons already written; new failures get a TODO
  for (const n of [
    ...failedNames,
    ...Object.keys(known).filter(isFlaky),
  ].sort()) {
    failures[n] = known[n] ?? "TODO: not triaged";
  }
  Deno.writeTextFileSync(
    expectationsPath,
    JSON.stringify(
      {
        failures,
        ...(expectations.conditional && {
          conditional: expectations.conditional,
        }),
      },
      null,
      2,
    ) + "\n",
  );
  console.log(`updated ${expectationsPath}`);
  Deno.exit(0);
}
Deno.exit(
  unexpectedFailures.length ||
    unexpectedPasses.length ||
    stale.length ||
    ran === 0
    ? 1
    : 0,
);
