#!/usr/bin/env -S bun run
// Copyright 2018-2026 the Deno authors. MIT license.

/* eslint-disable no-console -- CLI script: stdout is its interface */

// Checks that the helpers vendored in libs/transpile/helpers/ have not drifted
// from the @oxc-project/runtime release matching the oxc pin, and that they are
// the ones libs/transpile/helpers.rs embeds.
//
//   tools/check_helpers.js [--offline]
//
// --offline skips the comparison with the npm package.

import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { readFileSync } from "node:fs";
import { join, ROOT_PATH } from "./util.js";

// The @oxc-project/runtime release the helpers were copied from. It is released
// in lockstep with the oxc crates: bump it, and copy the helpers again, when
// they are bumped.
const RUNTIME_VERSION = "0.164.0";
const PACKAGE = `@oxc-project/runtime@${RUNTIME_VERSION}`;
const HELPERS_DIR = join(ROOT_PATH, "libs/transpile/helpers");

const problems = [];

function read(path) {
  return readFileSync(join(ROOT_PATH, path), "utf8");
}

function checkPin() {
  const pin = read("Cargo.toml").match(
    /^oxc_transformer\s*=\s*(?:\{[^}\n]*?\bversion\s*=\s*)?"=?([^"]+)"/m,
  )?.[1];
  if (pin !== RUNTIME_VERSION) {
    problems.push(
      `Cargo.toml pins oxc_transformer ${pin ?? "(not found)"}, ` +
        `tools/check_helpers.js expects ${RUNTIME_VERSION}`,
    );
  }
}

/** The names in the `helpers![...]` list of helpers.rs. */
function embeddedHelpers() {
  const list = read("libs/transpile/helpers.rs").match(
    /=\s*helpers!\[([^\]]*)\]/,
  )?.[1];
  if (list === undefined) {
    throw new Error("no helpers![...] list in libs/transpile/helpers.rs");
  }
  return new Set(Array.from(list.matchAll(/"([^"]+)"/g), (m) => m[1]));
}

function checkList(files) {
  const embedded = embeddedHelpers();
  const vendored = new Set(
    files.filter((f) => f.endsWith(".js")).map((f) => f.slice(0, -3)),
  );
  for (const name of embedded.difference(vendored)) {
    problems.push(`${name}: listed in helpers.rs, no ${name}.js`);
  }
  for (const name of vendored.difference(embedded)) {
    problems.push(`${name}.js: not listed in helpers.rs`);
  }
  for (const file of files) {
    if (!/^(.*\.js|LICENSE.*|README\.md)$/.test(file)) {
      problems.push(`${file}: unexpected file in libs/transpile/helpers/`);
    }
  }
}

async function compare(file, upstream) {
  const theirs = Bun.file(upstream);
  if (!(await theirs.exists())) {
    problems.push(`${file}: not in ${PACKAGE}`);
    return;
  }
  const ours = await Bun.file(join(HELPERS_DIR, file)).bytes();
  if (!Buffer.from(ours).equals(await theirs.bytes())) {
    problems.push(`${file}: differs from ${PACKAGE}`);
  }
}

/** Downloads the package into a fresh directory and compares the copies. */
async function checkPackage(files) {
  const temp = await mkdtemp(join(tmpdir(), "check-helpers-"));
  try {
    const packed = await Bun.$`npm pack ${PACKAGE} --json`
      .cwd(temp)
      .quiet()
      .nothrow();
    if (packed.exitCode !== 0) {
      problems.push(
        `could not fetch ${PACKAGE} (--offline skips this):\n` +
          packed.stderr.toString().trim(),
      );
      return;
    }
    const [tarball] = await readdir(temp);
    await Bun.$`tar -xzf ${join(temp, tarball)} -C ${temp}`.quiet();
    const root = join(temp, "package");

    for (const file of files.filter((f) => f.endsWith(".js"))) {
      await compare(file, join(root, "src/helpers/esm", file));
    }
    // Only the license files the package ships can be compared.
    for (const file of await readdir(root)) {
      if (!file.startsWith("LICENSE")) continue;
      if (files.includes(file)) await compare(file, join(root, file));
      else problems.push(`${file}: in ${PACKAGE}, not vendored`);
    }
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

const args = Bun.argv.slice(2);
if (args.some((arg) => arg !== "--offline")) {
  console.error("usage: tools/check_helpers.js [--offline]");
  process.exit(2);
}
const offline = args.includes("--offline");

const files = (await readdir(HELPERS_DIR)).sort();
checkPin();
checkList(files);
if (!offline) await checkPackage(files);

if (problems.length > 0) {
  console.error("vendored oxc helpers have drifted:");
  for (const problem of problems) console.error(`  ${problem}`);
  process.exit(1);
}
console.log(
  offline
    ? "oxc helpers match the pin and helpers.rs (package not compared)"
    : `oxc helpers match ${PACKAGE}`,
);
