#!/usr/bin/env -S bun run
// Copyright 2018-2026 the Deno authors. MIT license.

// Type checks the dev scripts in tools/ (`tools/tsconfig.json`) with the TypeScript 7 API.
//
//   tools/typecheck_tools.ts      (also run by tools/typecheck.ts)
//
// The scripts have no node_modules: Bun auto-installs what they import into its global cache, and the
// specifiers carry the version (`typescript@7.1.1-rc/async`). `bun check` and tsc only look in node_modules,
// so this script lays out a virtual one for the checker: `tools/node_modules/<package part of the specifier>`
// is a symbolic link, in a file-system layer of the snapshot (nothing is written to disk), to the directory
// Bun resolves the specifier to (`Bun.resolveSync`, which installs it first). With `preserveSymlinks`
// the linked files keep their tools/node_modules path, so the dependencies of a package resolve through
// links of their own: the dependencies listed in each linked package.json are linked as well, by name,
// at the version Bun picks for the declared range.
//
// The typings of the runtime (`Bun`, `node:*`) are not imported by anything: they are the types-only
// packages of TYPE_PACKAGES, reached through `"types": ["bun"]` in tools/tsconfig.json.

/* eslint-disable no-console -- CLI script: stdout is its interface */

import { API, formatDiagnostics } from "typescript@7.1.1-rc/async";
import { createFileSystemLayer } from "typescript@7.1.1-rc/fs";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { ROOT_PATH } from "./util.ts";

/** Types-only packages, pinned here as the imports pin the others. bun-types follows the Bun release. */
const TYPE_PACKAGES = ["@types/bun@1.4.5"];

const TOOLS = join(ROOT_PATH, "tools");
const TSCONFIG = join(TOOLS, "tsconfig.json");
/** Directories of test data (inputs of the selftests), not scripts. */
const SKIP_DIRS = new Set([
  "node_modules",
  "fixtures",
  "gen_ops_dts_fixtures",
  "gen_types_fixtures",
  "__pycache__",
]);

interface PackageJson {
  name?: string;
  version?: string;
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}

/** `@scope/name@1.2.3/sub/path` -> `@scope/name@1.2.3`; `name/sub` -> `name`. */
export function packagePart(specifier: string): string {
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0]!;
}

/** `@scope/name@1.2.3` -> `@scope/name`. */
export function packageName(part: string): string {
  const at = part.indexOf("@", 1);
  return at === -1 ? part : part.slice(0, at);
}

/** The bare specifiers the scripts import (not `node:`/`bun:` built-ins, not relative paths). */
async function bareSpecifiers(): Promise<Set<string>> {
  const transpiler = new Bun.Transpiler({ loader: "ts" });
  const specifiers = new Set<string>();
  async function walk(dir: string): Promise<void> {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) await walk(path);
      } else if (
        /\.[cm]?ts$/.test(entry.name) &&
        !entry.name.endsWith(".d.ts")
      ) {
        for (const { path: spec } of transpiler.scanImports(
          (await readFile(path, "utf8")).replace(/^#!.*/, ""),
        )) {
          if (!/^(\.|\/|node:|bun:?)/.test(spec)) specifiers.add(spec);
        }
      }
    }
  }
  await walk(TOOLS);
  return specifiers;
}

/** The root directory of the package `specifier` resolves to from `from` (installing it if needed). */
async function packageDir(specifier: string, from: string): Promise<string> {
  const name = packageName(packagePart(specifier));
  let dir = dirname(Bun.resolveSync(specifier, from));
  for (;;) {
    const manifest = Bun.file(join(dir, "package.json"));
    if (
      (await manifest.exists()) &&
      ((await manifest.json()) as PackageJson).name === name
    )
      return dir;
    const parent = dirname(dir);
    if (parent === dir)
      throw new Error(
        `no package.json named ${name} above ${Bun.resolveSync(specifier, from)}`,
      );
    dir = parent;
  }
}

/** Resolves a package root even when its exports hide package.json: through the specifier itself first. */
async function resolvePackage(
  part: string,
  from: string,
  specifiers: string[],
): Promise<string> {
  let lastError: unknown;
  for (const spec of [`${part}/package.json`, ...specifiers, part]) {
    try {
      return await packageDir(spec, from);
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError;
}

/** The symbolic links of the virtual tools/node_modules: link path -> host directory. */
export async function virtualNodeModules(): Promise<Map<string, string>> {
  const links = new Map<string, string>();
  const byPart = new Map<string, string[]>();
  for (const spec of [...(await bareSpecifiers()), ...TYPE_PACKAGES]) {
    // Types-only packages are looked up by name (`"types"`, `/// <reference types>`), not by specifier.
    const part = TYPE_PACKAGES.includes(spec)
      ? packageName(spec)
      : packagePart(spec);
    byPart.set(part, [...(byPart.get(part) ?? []), spec]);
  }
  const queue: [link: string, dir: string][] = [];
  for (const [part, specs] of byPart) {
    const dir = await resolvePackage(part, TOOLS, specs);
    links.set(part, dir);
    queue.push([part, dir]);
  }
  // The dependencies are linked flat, one version per name (a link inside a linked package would hide the
  // package: the layer would turn the link into a plain directory). Each dependency gets the version Bun
  // picks for its first range, re-picked for a later range that version is out of, which must then satisfy
  // every range seen.
  const ranges = new Map<string, string[]>();
  const versionOf = async (dir: string): Promise<string> =>
    ((await Bun.file(join(dir, "package.json")).json()) as PackageJson)
      .version ?? "0.0.0";
  while (queue.length > 0) {
    const [link, dir] = queue.shift()!;
    const manifest = (await Bun.file(
      join(dir, "package.json"),
    ).json()) as PackageJson;
    const wanted = { ...manifest.peerDependencies, ...manifest.dependencies };
    for (const [name, range] of Object.entries(wanted)) {
      const seen = [...(ranges.get(name) ?? []), range];
      ranges.set(name, seen);
      const current = links.get(name);
      if (
        current !== undefined &&
        Bun.semver.satisfies(await versionOf(current), range)
      )
        continue;
      if (current !== undefined && byPart.has(name)) {
        throw new Error(
          `${link} needs ${name}@${range}, but the scripts import ${name} at ${await versionOf(current)}`,
        );
      }
      const depDir = await resolvePackage(`${name}@${range}`, dir, []);
      const version = await versionOf(depDir);
      const unmet = seen.filter((r) => !Bun.semver.satisfies(version, r));
      if (unmet.length > 0) {
        throw new Error(
          `no single version of ${name} for the ranges ${seen.join(", ")} (${version} is out of ${unmet.join(", ")})`,
        );
      }
      links.set(name, depDir);
      queue.push([name, depDir]);
    }
  }
  return links;
}

export async function typecheckTools(): Promise<number> {
  const links = await virtualNodeModules();
  const symlinks = Object.fromEntries(
    [...links].map(([link, target]) => [
      join(TOOLS, "node_modules", link),
      { target, host: true },
    ]),
  );
  const api = new API({ cwd: ROOT_PATH });
  try {
    const snapshot = await api.createSnapshot({
      openProjects: [TSCONFIG],
      fileSystem: createFileSystemLayer([], { symlinks }),
    });
    const project = snapshot.getConfiguredProject(TSCONFIG);
    if (!project)
      throw new Error(`${relative(ROOT_PATH, TSCONFIG)} was not loaded`);
    const { program } = project;
    const diagnostics = (
      await Promise.all([
        program.getConfigFileParsingDiagnostics(),
        program.getProgramDiagnostics(),
        program.getGlobalDiagnostics(),
        program.getSyntacticDiagnostics(),
        program.getSemanticDiagnostics(),
      ])
    ).flat();
    if (diagnostics.length > 0) {
      process.stderr.write(
        formatDiagnostics(diagnostics, {
          getCurrentDirectory: () => ROOT_PATH,
          getCanonicalFileName: (fileName) => fileName,
          getNewLine: () => "\n",
        }),
      );
      process.stderr.write(`tools/: ${diagnostics.length} type error(s)\n`);
      return 1;
    }
    console.log(
      `tools/: no type errors in ${program.getRootFileNames().length} files`,
    );
    return 0;
  } finally {
    await api.close();
  }
}

if (import.meta.main) {
  if (Bun.argv.includes("--links")) {
    for (const [link, target] of await virtualNodeModules())
      console.log(`node_modules/${link} -> ${target}`);
  } else {
    process.exit(await typecheckTools());
  }
}
