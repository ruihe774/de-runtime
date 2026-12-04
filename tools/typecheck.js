#!/usr/bin/env -S bun run
// Copyright 2018-2026 the Deno authors. MIT license.

// Type checks the runtime's own TypeScript (`tsconfig.json`) with TypeScript 7
// and checks that `libs/core/ops.d.ts` is up to date.
import { join, ROOT_PATH } from "./util.js";

const gen = await Bun.$`deno run -A --no-config ${join(
  ROOT_PATH,
  "tools/gen_ops_dts.js",
)} --check`
  .cwd(ROOT_PATH)
  .nothrow();
if (gen.exitCode !== 0) process.exit(gen.exitCode);

const code = await Bun.$`bun check -p ${join(
  ROOT_PATH,
  "tsconfig.json",
)} --no-pretty`
  .cwd(ROOT_PATH)
  .nothrow();
process.exit(code.exitCode);
