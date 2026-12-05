#!/usr/bin/env -S bun run
// Copyright 2018-2026 the Deno authors. MIT license.
import { ROOT_PATH } from "./util.ts";

const cmd = Bun.argv.slice(2).includes("--check")
  ? Bun.$`bun fmt --check`
  : Bun.$`bun fmt`;
process.exit((await cmd.cwd(ROOT_PATH).nothrow()).exitCode);
