// Copyright 2018-2026 the Deno authors. MIT license.
/// FLAGS

import { parseArgs } from "@std/cli/parse-args";
import { fromFileUrl, join, resolve } from "@std/path";

export const ROOT_PATH = fromFileUrl(new URL("../../../", import.meta.url))
  .replace(/\/$/, "");
const SUITE_PATH = join(ROOT_PATH, "tests/wpt/suite");
/** Python environment for `wpt serve` / `wpt manifest`, created by `setup`. */
const VENV_PATH = join(ROOT_PATH, "target/wpt-venv");

export const {
  all,
  json,
  wptreport,
  quiet,
  release,
  rebuild,
  ["--"]: rest,
  ["auto-config"]: autoConfig,
  ["inspect-brk"]: inspectBrk,
  ["no-ignore"]: noIgnore,
  binary,
} = parseArgs(Deno.args, {
  "--": true,
  boolean: [
    "all",
    "quiet",
    "release",
    "no-interactive",
    "inspect-brk",
    "no-ignore",
  ],
  string: ["json", "wptreport", "binary"],
});

export function denoBinary() {
  if (binary) {
    return resolve(binary);
  }
  const fromEnv = Deno.env.get("DE_RUNTIME");
  if (fromEnv) return resolve(fromEnv);
  const ext = Deno.build.os === "windows" ? ".exe" : "";
  return join(
    ROOT_PATH,
    `./target/${release ? "release" : "debug"}/de-runtime${ext}`,
  );
}

/// WPT TEST MANIFEST

export interface Manifest {
  items: {
    testharness: ManifestFolder;
  };
}
export interface ManifestFolder {
  [key: string]: ManifestFolder | ManifestTest;
}
export type ManifestTest = [
  hash: string,
  ...variations: ManifestTestVariation[],
];
export type ManifestTestVariation = [
  path: string,
  options: ManifestTestOptions,
];
export interface ManifestTestOptions {
  // deno-lint-ignore camelcase
  script_metadata: [string, string][];
  timeout?: string;
}

const MANIFEST_PATH = join(ROOT_PATH, "./tests/wpt/runner/manifest.json");

export async function updateManifest() {
  const status = await runPy(
    [
      "wpt",
      "manifest",
      "--tests-root",
      ".",
      "-p",
      MANIFEST_PATH,
      ...(rebuild ? ["--rebuild"] : []),
    ],
    {},
  ).status;
  assert(status.success, "updating wpt manifest should succeed");
}

export function getManifest(): Manifest {
  const manifestText = Deno.readTextFileSync(MANIFEST_PATH);
  return JSON.parse(manifestText);
}

/// WPT TEST EXPECTATIONS

export const EXPECTATIONS_DIR = join(
  ROOT_PATH,
  "./tests/wpt/runner/expectations",
);

export interface TestExpectation {
  ignore?: boolean;
  expectedFailures?: string[];
  flaky?: boolean;
}

export interface Expectation {
  [key: string]: Expectation | boolean | TestExpectation;
}

export function getExpectation(): Expectation {
  const expectation: Expectation = {};
  for (const entry of Deno.readDirSync(EXPECTATIONS_DIR)) {
    if (
      !entry.isFile || !entry.name.endsWith(".json") ||
      entry.name === "schema.json"
    ) continue;
    const suiteName = entry.name.slice(0, -".json".length);
    const text = Deno.readTextFileSync(join(EXPECTATIONS_DIR, entry.name));
    expectation[suiteName] = JSON.parse(text);
  }
  return expectation;
}

export function saveExpectation(
  expectation: Expectation,
  path?: string,
) {
  if (path) {
    // Write single merged file (used for tmp diff in `run` command)
    Deno.writeTextFileSync(
      path,
      JSON.stringify(expectation, undefined, "  ") + "\n",
    );
    return;
  }

  // Write each top-level key to its own file in the expectations directory
  const existingFiles = new Set<string>();
  for (const entry of Deno.readDirSync(EXPECTATIONS_DIR)) {
    if (entry.isFile && entry.name.endsWith(".json")) {
      existingFiles.add(entry.name);
    }
  }

  const writtenFiles = new Set<string>();
  for (const [key, value] of Object.entries(expectation)) {
    const fileName = `${key}.json`;
    writtenFiles.add(fileName);
    Deno.writeTextFileSync(
      join(EXPECTATIONS_DIR, fileName),
      JSON.stringify(value, undefined, "  ") + "\n",
    );
  }

  // Remove files for keys no longer present (but never remove schema.json)
  for (const fileName of existingFiles) {
    if (!writtenFiles.has(fileName) && fileName !== "schema.json") {
      Deno.removeSync(join(EXPECTATIONS_DIR, fileName));
    }
  }
}

export function getExpectFailForCase(
  expectation: boolean | TestExpectation,
  caseName: string,
): boolean {
  if (noIgnore) return false;
  if (typeof expectation === "boolean") {
    return !expectation;
  }
  return expectation.expectedFailures?.includes(caseName) ?? false;
}

/// UTILS

class AssertionError extends Error {
  override name = "AssertionError";
  constructor(message: string) {
    super(message);
  }
}

export function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new AssertionError(message);
  }
}

/**
 * Runs `python <args>` in the suite directory. A `wpt ...` invocation is run
 * with the venv that `setup` creates, so wpt does not build its own.
 */
export function runPy<T extends Omit<Deno.CommandOptions, "cwd">>(
  args: string[],
  options: T,
): Deno.ChildProcess {
  if (args[0] === "wpt") {
    args = [
      "wpt",
      "--venv",
      VENV_PATH,
      "--skip-venv-setup",
      ...args.slice(1),
    ];
  }
  return new Deno.Command(venvPython(), {
    args,
    stdout: "inherit",
    stderr: "inherit",
    ...options,
    cwd: SUITE_PATH,
  }).spawn();
}

function venvPython(): string {
  return join(VENV_PATH, "bin", "python");
}

export async function runGitDiff(args: string[]): Promise<void> {
  await new Deno.Command("git", {
    args: ["diff", ...args],
    stdout: "inherit",
    stderr: "inherit",
    cwd: ROOT_PATH,
  }).output();
}

/**
 * Creates the Python environment (3.11, as the WPT server requires) with `uv`
 * unless it already exists.
 */
export async function checkPy3Available() {
  try {
    Deno.statSync(venvPython());
  } catch {
    const run = async (cmd: string, args: string[]) => {
      const { success } = await new Deno.Command(cmd, {
        args,
        stdout: "inherit",
        stderr: "inherit",
      }).output().catch(() => ({ success: false }));
      assert(success, `${cmd} ${args.join(" ")} failed (is uv installed?)`);
    };
    await run("uv", ["venv", "--python", "3.11", VENV_PATH]);
    await run("uv", [
      "pip",
      "install",
      "--python",
      venvPython(),
      "pyyaml==6.0.1",
      "zstandard",
    ]);
  }
  const { success, stdout } = await runPy(["--version"], { stdout: "piped" })
    .output();
  assert(success, "failed to run python --version");
  const output = new TextDecoder().decode(stdout);
  assert(
    output.includes("Python 3.11"),
    `${venvPython()} is not Python 3.11.x (${output.trim()}); delete ${VENV_PATH} and run setup again`,
  );
}

export function escapeLoneSurrogates(input: string): string;
export function escapeLoneSurrogates(input: string | null): string | null;
export function escapeLoneSurrogates(input: string | null): string | null {
  if (input === null) return null;
  return input.replace(
    /[\uD800-\uDFFF]/gu,
    (match) => `U+${match.charCodeAt(0).toString(16)}`,
  );
}

/// WPTREPORT

export async function generateRunInfo(): Promise<unknown> {
  const oses: Record<string, string> = {
    "windows": "win",
    "darwin": "mac",
    "linux": "linux",
    "freebsd": "freebsd",
    "openbsd": "openbsd",
  };
  // tests/wpt/suite/VERSION: "<url> <commit>"
  const revision = Deno.readTextFileSync(join(SUITE_PATH, "VERSION")).trim()
    .split(" ").pop()!;
  const proc2 = await new Deno.Command(denoBinary(), {
    args: ["eval", "console.log(JSON.stringify(Deno.version))"],
    cwd: SUITE_PATH,
  }).output();
  const version = JSON.parse(new TextDecoder().decode(proc2.stdout));
  const runInfo = {
    "os": oses[Deno.build.os],
    "processor": Deno.build.arch,
    "version": "unknown",
    "os_version": "unknown",
    "bits": 64,
    "has_sandbox": true,
    "webrender": false,
    "automation": false,
    "linux_distro": "unknown",
    "revision": revision,
    "python_version": 3,
    "product": "de-runtime",
    "debug": false,
    "browser_version": version.deno,
    "browser_channel": version.deno.includes("+") ? "canary" : "stable",
    "verify": false,
    "wasm": false,
    "headless": true,
  };
  return runInfo;
}
