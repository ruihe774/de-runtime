#!/usr/bin/env -S deno run --allow-all --no-config
// Copyright 2018-2026 the Deno authors. MIT license.

// JS/TS lint for the repository, run with a plain `deno` (not de-runtime).
// Rust is linted by `cargo clippy` (see CLAUDE.md), not here.

// deno-lint-ignore-file no-console

import { getSources, ROOT_PATH } from "./util.js";

const promises = [lintJS(), lintBootstraps()];

const results = await Promise.allSettled(promises);
for (const result of results) {
  if (result.status === "rejected") {
    console.error(result.reason);
    Deno.exit(1);
  }
}

async function lintJS() {
  const configPath = await Deno.makeTempFile({ suffix: ".json" });
  try {
    await Deno.writeTextFile(
      configPath,
      JSON.stringify({
        lint: {
          rules: {
            tags: ["recommended"],
            include: [
              "ban-untagged-todo",
              "camelcase",
              "no-console",
              "guard-for-in",
            ],
            exclude: ["no-invalid-triple-slash-reference"],
          },
        },
      }),
    );

    const sourceFiles = await getSources(ROOT_PATH, [
      "*.js",
      "*.ts",
      ":!:cli/tsc/**",
      ":!:ext/**",
      ":!:runtime/**",
      ":!:libs/**",
      ":!:vendor/**",
      ":!:target/",
      // Transpile fixtures: deliberately use any/console/namespaces/unused
      // bindings (and a syntax error), and tests assert on their line numbers.
      ":!:tests/smoke/transpile/**",
      ":!:tests/smoke/accessor.ts",
      ":!:tests/specs/**",
      ":!:tests/testdata/**",
      ":!:tests/unit/**",
      ":!:tests/util/std/**",
      ":!:tests/util/deno_dom/**",
      ":!:tests/wpt/runner/**",
      ":!:tests/wpt/suite/**",
    ]);

    if (!sourceFiles.length) {
      return;
    }

    const chunks = splitToChunks(
      sourceFiles,
      `${Deno.execPath()} lint --config=`.length + configPath.length,
    );
    const pending = [];
    for (const chunk of chunks) {
      const cmd = new Deno.Command(Deno.execPath(), {
        cwd: ROOT_PATH,
        args: ["lint", "--config=" + configPath, ...chunk],
        // capture to not conflict with clippy output
        stderr: "piped",
      });
      pending.push(
        cmd.output().then(({ stderr, code }) => {
          if (code > 0) {
            const decoder = new TextDecoder();
            console.log("\n------ deno lint ------");
            console.log(decoder.decode(stderr));
            throw new Error("deno lint failed");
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

// Bootstrap files need a separate lint run because prefer-primordials applies
// only to them. Implemented as an internal Deno lint plugin (not the public
// deno_lint rule) — see tools/lint_plugins/prefer_primordials.ts.
async function lintBootstraps() {
  const pluginPath = import.meta
    .resolve("./lint_plugins/prefer_primordials.ts");

  // Create a temp deno.json config that only enables our plugin.
  const configPath = await Deno.makeTempFile({ suffix: ".json" });
  try {
    await Deno.writeTextFile(
      configPath,
      JSON.stringify({
        lint: {
          plugins: [pluginPath],
          rules: {
            tags: ["recommended"],
            include: [
              "ban-untagged-todo",
              "camelcase",
              "no-console",
              "guard-for-in",
            ],
            exclude: ["no-invalid-triple-slash-reference"],
          },
        },
      }),
    );

    const sourceFiles = await getSources(ROOT_PATH, [
      "runtime/**/*.js",
      "runtime/**/*.ts",
      "ext/**/*.js",
      "ext/**/*.ts",
      ":!:ext/**/*.d.ts",
      ":!:runtime/cpu_profiler/flamegraph.js",
    ]);

    if (!sourceFiles.length) {
      return;
    }

    const chunks = splitToChunks(
      sourceFiles,
      `${Deno.execPath()} lint --config=`.length + configPath.length,
    );
    const pending = [];
    for (const chunk of chunks) {
      const cmd = new Deno.Command(Deno.execPath(), {
        cwd: ROOT_PATH,
        args: ["lint", "--config=" + configPath, ...chunk],
        // capture to not conflict with clippy output
        stderr: "piped",
      });
      pending.push(
        cmd.output().then(({ stderr, code }) => {
          if (code > 0) {
            const decoder = new TextDecoder();
            console.log("\n------ deno lint bootstraps ------");
            console.log(decoder.decode(stderr));
            throw new Error("deno lint bootstraps failed");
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
