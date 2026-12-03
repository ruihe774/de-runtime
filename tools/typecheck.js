#!/usr/bin/env -S deno run --allow-all --no-config
// Copyright 2018-2026 the Deno authors. MIT license.

// Type checks the runtime's own TypeScript (`tsconfig.json`) with TypeScript 7
// and checks that `libs/core/ops.d.ts` is up to date.
import { join, ROOT_PATH } from "./util.js";

const gen = await new Deno.Command("deno", {
  args: [
    "run",
    "-A",
    "--no-config",
    join(ROOT_PATH, "tools/gen_ops_dts.js"),
    "--check",
  ],
  cwd: ROOT_PATH,
  stdout: "inherit",
  stderr: "inherit",
}).output();
if (gen.code !== 0) Deno.exit(gen.code);

const { code } = await new Deno.Command("deno", {
  args: [
    "run",
    "-A",
    "--no-config",
    "npm:typescript@7.0.2/tsc",
    "-p",
    join(ROOT_PATH, "tsconfig.json"),
  ],
  cwd: ROOT_PATH,
  stdout: "inherit",
  stderr: "inherit",
}).output();
Deno.exit(code);
