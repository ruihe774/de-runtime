#!/usr/bin/env -S bun run
// Copyright 2018-2026 the Deno authors. MIT license.

/* eslint-disable no-console -- CLI script: stdout is its interface */

// Lists the ops of `libs/core/ops.d.ts` (generated from the `#[op2]`
// functions, see `tools/gen_ops_dts.js`) that nothing uses. A name counts as
// used when a tracked `.rs`, `.js`, `.ts`, `.mjs` or `.py` file mentions it
// anywhere except in:
//   - its definition (`fn op_x`),
//   - a registration entry of an `extension!` list (a line holding only
//     `op_x,` or `path::op_x,`),
//   - a comment line.
// Markdown, `vendor/`, `docs/records/` and `CHANGES.md` are not searched.
//
// It is a text search: a name built at run time (`Deno.core.ops[name]`) is not
// seen, so every candidate needs a look at its callers before removal.
//
//   tools/unused_ops.js [--tests] [--check]
//
//   --tests   also list the ops only the tests of `libs/` and `tests/` use
//   --check   exit 1 when there is an unused op
import { readFile } from "node:fs/promises";
import { join, ROOT_PATH } from "./util.js";

const args = Bun.argv.slice(2);
const flags = new Set(args);
for (const arg of args) {
  if (arg !== "--tests" && arg !== "--check") {
    console.error(`unknown argument: ${arg}`);
    process.exit(2);
  }
}

const dts = await readFile(join(ROOT_PATH, "libs/core/ops.d.ts"), "utf8");
const ops = new Set(
  [...dts.matchAll(/^export declare function (op_\w+)/gm)].map((m) => m[1]),
);
if (ops.size === 0) {
  console.error("no ops found in libs/core/ops.d.ts");
  process.exit(2);
}

const listed =
  await Bun.$`git ls-files -z -- '*.rs' '*.js' '*.ts' '*.mjs' '*.py' \
  ':!libs/core/ops.d.ts' ':!vendor' ':!docs/records'`
    .cwd(ROOT_PATH)
    .text();
const files = listed.split("\0").filter(Boolean);

const isTestPath = (path) => /(^|\/)tests?\//.test(path);

// op name -> files that use it
const uses = new Map([...ops].map((name) => [name, new Set()]));
await Promise.all(
  files.map(async (path) => {
    let text;
    try {
      text = await readFile(join(ROOT_PATH, path), "utf8");
    } catch {
      return; // deleted in the working tree
    }
    const isRust = path.endsWith(".rs");
    for (const line of text.split("\n")) {
      if (!line.includes("op_")) continue;
      const trimmed = line.trim();
      if (trimmed.startsWith("//")) continue;
      for (const name of new Set(trimmed.match(/\bop_\w+/g))) {
        const set = uses.get(name);
        if (!set) continue;
        if (isRust) {
          if (new RegExp(`\\bfn ${name}\\b`).test(trimmed)) continue;
          if (new RegExp(`^(\\w+::)*${name},?$`).test(trimmed)) continue;
        }
        set.add(path);
      }
    }
  }),
);

const unused = [];
const testOnly = [];
for (const [name, paths] of [...uses].sort(([a], [b]) => (a < b ? -1 : 1))) {
  if (paths.size === 0) unused.push(name);
  else if ([...paths].every(isTestPath)) testOnly.push(name);
}

console.log(`${unused.length} of ${ops.size} ops are unused:`);
for (const name of unused) console.log(`  ${name}`);
if (flags.has("--tests")) {
  console.log(`${testOnly.length} ops are used only by tests:`);
  for (const name of testOnly) console.log(`  ${name}`);
}
if (flags.has("--check") && unused.length > 0) process.exit(1);
