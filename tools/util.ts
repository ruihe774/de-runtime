// Copyright 2018-2026 the Deno authors. MIT license.

// Helpers for the dev scripts in this directory. They run with Bun and use
// `node:` built-ins and Bun APIs.

import { dirname, join } from "node:path";
import { existsSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
export { dirname, join };

export const ROOT_PATH = dirname(dirname(fileURLToPath(import.meta.url)));

let isKnownJjRepo: boolean | undefined = undefined;
function isJjRepo(): boolean {
  if (isKnownJjRepo !== undefined) {
    return isKnownJjRepo;
  }
  isKnownJjRepo = existsSync(join(ROOT_PATH, ".jj"));
  return isKnownJjRepo;
}

async function run(
  cmd: string,
  args: string[],
  cwd?: string,
): Promise<{ success: boolean; output: string }> {
  const proc = Bun.spawn([cmd, ...args], {
    ...(cwd === undefined ? {} : { cwd }),
    stdout: "pipe",
    stderr: "inherit",
  });
  const [output, code] = await Promise.all([
    new Response(proc.stdout).text(),
    proc.exited,
  ]);
  return { success: code === 0, output };
}

async function getFilesFromGit(
  baseDir: string,
  args: string[],
): Promise<string[]> {
  const { success, output } = await run("git", args);
  if (!success) {
    throw new Error("gitLsFiles failed");
  }

  const files = output
    .split("\0")
    .filter((line) => line.length > 0)
    .map((filePath) => {
      try {
        return realpathSync(join(baseDir, filePath));
      } catch {
        return null;
      }
    })
    .filter((filePath): filePath is string => filePath !== null);

  return files;
}

// Translate a single git pathspec into an equivalent jj `glob:` pattern. git
// pathspec wildcards match across `/` (fnmatch without FNM_PATHNAME) and a
// trailing directory matches everything under it, but jj's `glob:` `*` stops at
// `/`. So map the directory-recursive forms to `**`.
function normalizeGitGlob(glob: string): string {
  // `*.ext` matches at any depth in git.
  const extMatch = glob.match(/^\*(\..+)/);
  if (extMatch) {
    return "**/*" + extMatch[1];
  }
  // A trailing directory (`foo/`) is a recursive prefix match.
  if (glob.endsWith("/")) {
    return glob + "**";
  }
  // A trailing `foo/*` matches recursively in git (the `*` crosses `/`).
  if (glob.endsWith("/*")) {
    return glob.slice(0, -1) + "**";
  }
  return glob;
}

function gitGlobsToJjFileset(patterns: string[]): string[] {
  if (patterns.length === 0) {
    return ['glob:"*"'];
  }
  let output = "";
  const negative: string[] = [];
  const positive: string[] = [];
  for (const pattern of patterns) {
    if (pattern.startsWith(":!:")) {
      negative.push(pattern.replace(/^:!:/, ""));
    } else {
      positive.push(pattern);
    }
  }
  for (let i = 0; i < positive.length; i++) {
    const glob = normalizeGitGlob(positive[i]!);
    if (i === 0) {
      output += `(glob-i:"${glob}"`;
    } else {
      output += ' | glob-i:"' + glob + '"';
    }
  }
  output += ")";
  if (negative.length) {
    output += " ~ ";
  }
  for (let i = 0; i < negative.length; i++) {
    const glob = normalizeGitGlob(negative[i]!);
    if (i === 0) {
      output += `(glob-i:"${glob}"`;
    } else {
      output += ' | glob-i:"' + glob + '"';
    }
  }
  if (negative.length) {
    output += ")";
  }
  return [output];
}

async function getFilesFromJj(
  baseDir: string,
  patterns: string[],
): Promise<string[]> {
  baseDir = realpathSync(baseDir);
  const jjPatterns = gitGlobsToJjFileset(patterns);
  const cmd = ["file", "list", ...jjPatterns];
  const { success, output } = await run("jj", cmd, baseDir);
  if (!success) {
    throw new Error("getFilesFromJj failed");
  }
  const files = output
    .split("\n")
    .filter((line) => line.length > 0)
    .map((filePath) => {
      try {
        return realpathSync(join(baseDir, filePath));
      } catch {
        return null;
      }
    })
    .filter((filePath): filePath is string => filePath !== null);
  return files;
}

export function gitLsFiles(
  baseDir: string,
  patterns: string[],
): Promise<string[]> {
  if (isJjRepo()) {
    return getFilesFromJj(baseDir, patterns);
  }
  baseDir = realpathSync(baseDir);
  const cmd = [
    "-C",
    baseDir,
    "ls-files",
    "-z",
    "--exclude-standard",
    "--cached",
    "--modified",
    "--others",
    "--",
    ...patterns,
  ];
  return getFilesFromGit(baseDir, cmd);
}

/** List all files staged for commit */
function gitStaged(baseDir: string, patterns: string[]): Promise<string[]> {
  baseDir = realpathSync(baseDir);
  const cmd = [
    "-C",
    baseDir,
    "diff",
    "--staged",
    "--diff-filter=ACMR",
    "--name-only",
    "-z",
    "--",
    ...patterns,
  ];
  return getFilesFromGit(baseDir, cmd);
}

/**
 *  Recursively list all files in (a subdirectory of) a git worktree.
 *    * Optionally, glob patterns may be specified to e.g. only list files with a
 *      certain extension.
 *    * Untracked files are included, unless they're listed in .gitignore.
 *    * Directory names themselves are not listed (but the files inside are).
 *    * Submodules and their contents are ignored entirely.
 *    * This function fails if the query matches no files.
 *
 * If --staged argument was provided when program is run
 * only staged sources will be returned.
 */
export async function getSources(
  baseDir: string,
  patterns: string[],
): Promise<string[]> {
  const stagedOnly = Bun.argv.slice(2).includes("--staged");

  if (stagedOnly) {
    return await gitStaged(baseDir, patterns);
  } else {
    return await gitLsFiles(baseDir, patterns);
  }
}
