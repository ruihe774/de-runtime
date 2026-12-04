#!/usr/bin/env -S deno run --allow-all --no-config
// Copyright 2018-2026 the Deno authors. MIT license.

// JS/TS lint for the repository: `bun lint`, spawned from a plain `deno` (not de-runtime) that
// only picks the files. Rust is linted by `cargo clippy` (see CLAUDE.md), not here.
// The rules are the Deno ones this repo used (see tools/bun_lint/rules.js).

/* eslint-disable no-console */

import { getSources, ROOT_PATH } from "./util.js";
import { bunConfig } from "./bun_lint/rules.js";

const PLUGIN_PATH = new URL("./bun_lint/prefer_primordials.ts", import.meta.url)
  .pathname;

const promises = [lintJS(), lintBootstraps()];

const results = await Promise.allSettled(promises);
for (const result of results) {
  if (result.status === "rejected") {
    console.error(result.reason);
    Deno.exit(1);
  }
}

function lintJS() {
  return lint("bun lint", {
    bootstrap: false,
    patterns: [
      "*.js",
      "*.ts",
      ":!:cli/tsc/**",
      ":!:ext/**",
      ":!:runtime/**",
      ":!:libs/**",
      ":!:vendor/**",
      ":!:target/",
      ":!:tests/specs/**",
      ":!:tests/testdata/**",
      ":!:tests/unit/**",
      ":!:tests/util/std/**",
      ":!:tests/util/deno_dom/**",
      ":!:tests/wpt/runner/**",
      ":!:tests/wpt/suite/**",
    ],
  });
}

// Bootstrap files need a separate lint run because prefer-primordials applies
// only to them. It is an internal ESLint plugin (not a public rule), see
// tools/bun_lint/prefer_primordials.ts.
function lintBootstraps() {
  return lint("bun lint bootstraps", {
    bootstrap: true,
    patterns: [
      "runtime/**/*.js",
      "runtime/**/*.ts",
      "ext/**/*.js",
      "ext/**/*.ts",
      ":!:ext/**/*.d.ts",
      ":!:runtime/cpu_profiler/flamegraph.js",
    ],
  });
}

async function lint(name, { bootstrap, patterns }) {
  const sourceFiles = await getSources(ROOT_PATH, patterns);
  if (!sourceFiles.length) {
    return;
  }

  const configPath = await Deno.makeTempFile({ suffix: ".json" });
  try {
    await Deno.writeTextFile(
      configPath,
      JSON.stringify(bunConfig({ bootstrap, pluginPath: PLUGIN_PATH })),
    );
    const args = [
      "lint",
      "--no-config-lookup",
      "--no-script",
      "--max-warnings=0",
      "--report-unused-disable-directives-severity=error",
      "--config=" + configPath,
    ];
    const chunks = splitToChunks(sourceFiles, `bun ${args.join(" ")}`.length);
    const pending = [];
    for (const chunk of chunks) {
      const cmd = new Deno.Command("bun", {
        cwd: ROOT_PATH,
        args: [...args, ...chunk],
        // capture to not conflict with clippy output
        stdout: "piped",
        stderr: "piped",
      });
      pending.push(
        cmd.output().then(({ stdout, stderr, code }) => {
          if (code > 0) {
            const decoder = new TextDecoder();
            console.log(`\n------ ${name} ------`);
            console.log(decoder.decode(stdout) + decoder.decode(stderr));
            throw new Error(`${name} failed`);
          }
        }),
      );
    }
    const results = await Promise.allSettled(pending);
    for (const result of results) {
      if (result.status === "rejected") {
        throw new Error(result.reason);
      }
    }
  } finally {
    await Deno.remove(configPath);
  }
}

function splitToChunks(paths, initCmdLen) {
  let cmdLen = initCmdLen;
  const MAX_COMMAND_LEN = 30000;
  const chunks = [[]];
  for (const p of paths) {
    if (cmdLen + p.length > MAX_COMMAND_LEN) {
      chunks.push([p]);
      cmdLen = initCmdLen;
    } else {
      chunks[chunks.length - 1].push(p);
      cmdLen += p.length;
    }
  }
  return chunks;
}
