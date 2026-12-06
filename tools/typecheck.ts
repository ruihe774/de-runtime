#!/usr/bin/env -S bun run
// Copyright 2018-2026 the Deno authors. MIT license.

// Type checks the runtime's own TypeScript (`tsconfig.json`) with TypeScript 7
// and checks that `libs/core/ops.d.ts` and `cli/dts/lib.de-runtime.d.ts` (tools/gen_types.ts) are up to date.
// Then type checks the dev scripts in tools/ (tools/typecheck_tools.ts).
import { join, ROOT_PATH } from "./util.ts";
import { typecheckTools } from "./typecheck_tools.ts";

const gen = await Bun.$`bun ${join(ROOT_PATH, "tools/gen_ops_dts.ts")} --check`
  .cwd(ROOT_PATH)
  .nothrow();
if (gen.exitCode !== 0) process.exit(gen.exitCode);

const code = await Bun.$`bun check -p ${join(
  ROOT_PATH,
  "tsconfig.json",
)} --no-pretty`
  .cwd(ROOT_PATH)
  .nothrow();
if (code.exitCode !== 0) process.exit(code.exitCode);

// The type definitions `de-runtime types` prints (cli/dts/lib.de-runtime.d.ts) are generated from the sources:
// they must be up to date, and a consumer's view of them (cli/dts/usage_test.ts) must type check.
const types = await Bun.$`bun ${join(ROOT_PATH, "tools/gen_types.ts")} --check`
  .cwd(ROOT_PATH)
  .nothrow();
if (types.exitCode !== 0) process.exit(types.exitCode);
const dts = await Bun.$`bun check -p ${join(
  ROOT_PATH,
  "cli/dts/tsconfig.json",
)} --no-pretty`
  .cwd(ROOT_PATH)
  .nothrow();
if (dts.exitCode !== 0) process.exit(dts.exitCode);

process.exit(await typecheckTools());
