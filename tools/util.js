// Copyright 2018-2026 the Deno authors. MIT license.

// Helpers for the dev scripts in this directory. They run with a plain `deno`
// (not the de-runtime binary), so they only use `node:` built-ins.

import { dirname, join } from "node:path";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
export { dirname, join };

export const ROOT_PATH = dirname(dirname(fileURLToPath(import.meta.url)));

let isKnownJjRepo = undefined;
function isJjRepo() {
  if (isKnownJjRepo !== undefined) {
    return isKnownJjRepo;
  }
  isKnownJjRepo = existsSync(join(ROOT_PATH, ".jj"));
  return isKnownJjRepo;
}

async function getFilesFromGit(baseDir, args) {
  const { success, stdout } = await new Deno.Command("git", {
    stderr: "inherit",
    args,
  }).output();
  const output = new TextDecoder().decode(stdout);
  if (!success) {
    throw new Error("gitLsFiles failed");
  }

  const files = output
    .split("\0")
    .filter((line) => line.length > 0)
    .map((filePath) => {
      try {
        return Deno.realPathSync(join(baseDir, filePath));
      } catch {
        return null;
      }
    })
    .filter((filePath) => filePath !== null);

  return files;
}

// Translate a single git pathspec into an equivalent jj `glob:` pattern. git
// pathspec wildcards match across `/` (fnmatch without FNM_PATHNAME) and a
// trailing directory matches everything under it, but jj's `glob:` `*` stops at
// `/`. So map the directory-recursive forms to `**`.
function normalizeGitGlob(glob) {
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

function gitGlobsToJjFileset(patterns) {
  if (patterns.length === 0) {
    return ['glob:"*"'];
  }
  let output = "";
  const negative = [];
  /** @type {string[]} */
  const positive = [];
  for (let i = 0; i < patterns.length; i++) {
    if (patterns[i].startsWith(":!:")) {
      negative.push(patterns[i].replace(/^:!:/, ""));
    } else {
      positive.push(patterns[i]);
    }
  }
  for (let i = 0; i < positive.length; i++) {
    const glob = normalizeGitGlob(positive[i]);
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
    const glob = normalizeGitGlob(negative[i]);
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

async function getFilesFromJj(baseDir, patterns) {
  baseDir = Deno.realPathSync(baseDir);
  const jjPatterns = gitGlobsToJjFileset(patterns);
  const cmd = [
    "file",
    "list",
    ...jjPatterns,
  ];
  const { success, stdout } = await new Deno.Command(
    "jj",
    {
      stderr: "inherit",
      args: cmd,
      cwd: baseDir,
    },
  ).output();
  const output = new TextDecoder().decode(stdout);
  if (!success) {
    throw new Error("getFilesFromJj failed");
  }
  const files = output.split("\n").filter((line) => line.length > 0)
    .map((filePath) => {
      try {
        return Deno.realPathSync(join(baseDir, filePath));
      } catch {
        return null;
      }
    })
    .filter((filePath) => filePath !== null);
  return files;
}

export function gitLsFiles(baseDir, patterns) {
  if (isJjRepo()) {
    return getFilesFromJj(baseDir, patterns);
  }
  baseDir = Deno.realPathSync(baseDir);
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
function gitStaged(baseDir, patterns) {
  baseDir = Deno.realPathSync(baseDir);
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
export async function getSources(baseDir, patterns) {
  const stagedOnly = Deno.args.includes("--staged");

  if (stagedOnly) {
    return await gitStaged(baseDir, patterns);
  } else {
    return await gitLsFiles(baseDir, patterns);
  }
}
