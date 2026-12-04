#!/usr/bin/env -S bun run
// Copyright 2018-2026 the Deno authors. MIT license.
import { ROOT_PATH } from "./util.js";

const cmd = Bun.argv.slice(1).includes("--check")
  ? Bun.$`bun fmt --check`
  : Bun.$`bun fmt`;
process.exit((await cmd.cwd(ROOT_PATH).nothrow()).exitCode);
