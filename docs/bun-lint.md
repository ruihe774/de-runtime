# `bun lint` for the JS/TS lint (branch `bun-lint`)

`tools/lint.js` runs under Bun, picks the files (`tools/util.js` `getSources`) and spawns
`bun lint --no-config-lookup --no-script --config=<generated>` for the same two groups as before:
everything, and the `runtime/` + `ext/` bootstraps that also get `prefer-primordials`. About 0.15 s
(`deno lint` took about 0.5 s). Tested with Bun 1.4.6-canary.

- `tools/lint.js --rules` prints the enabled rules with their options.
- Beyond Deno's set: ESLint `recommended` and typescript-eslint `recommended` (`EXTRA_RULES`), and for the `.ts` files of
  `tsconfig.json` (`ext/`, `runtime/js/`) the type-aware rules of `recommended-type-checked` plus a few of `strict-type-checked`
  (`TYPE_AWARE_RULES`; run with `--type-aware --tsconfig=tsconfig.json`). The comments in `rules.js` list what was left out and why
  (check a rule with `bun lint --explain=<rule>`); in particular the `no-unsafe-*` family, which needs a typed `libs/core/ops.d.ts` first.
- `rules.js`: the Deno rule name to Bun rule name mapping, and `bunConfig()`, the generated config
  (oxlint JSON format).
- `deno_internal_plugin.ts`: the ESLint-API port of Deno's internal plugin (`prefer-primordials`, `require-disable-reason`, `no-file-wide-any`), plus `ban-untagged-todo` (no Bun
  built-in). Loaded through `jsPlugins`; Bun runs ESLint plugins in JS, no `eslint` package needed.

## Notes from the migration

- Bun does not honour `deno-lint-ignore`. The ~215 comments were rewritten once to `eslint-disable-next-line` /
  `eslint-disable` (same rules, renamed). Unused `eslint-disable` comments are only reported by default with an ESLint config, not with the oxlint JSON one used here, so `tools/lint.js` passes `--report-unused-disable-directives-severity=error` (Deno's `ban-unused-ignore`).
- Of the 90 Deno rules enabled before, 67 have a same-named or renamed Bun rule (core ESLint, `@typescript-eslint`), and
  `ban-untagged-todo` is our own plugin rule (68 enabled in total). 11 JSX rules are moot (no JSX here). Dropped, no
  Bun counterpart: `ban-unknown-rule-code`, `ban-untagged-ignore`, `ban-unused-ignore` (partly
  `--report-unused-disable-directives`), `no-await-in-sync-fn` (a parse error anyway),
  `no-deprecated-deno-api`, `no-empty-enum`, `no-import-assertions`, `no-sloppy-imports`,
  `no-unversioned-import`. `no-window` and `no-window-prefix` are dropped on purpose: `window` does not exist in
  this runtime, so a use is a type error in `ext/` and `runtime/js` (`lib` is `esnext`, no DOM) and a
  ReferenceError anywhere else.
- Options tuned to give the diagnostics Deno gave: `no-unused-vars` (`args: all`, `_` ignored), `prefer-const`
  (`destructuring: all`), `camelcase` (`ignoreImports`,
  `ignoreDestructuring`, allow `op_*` and `NumberMAX_SAFE_INTEGER`). `categories.correctness = off` and
  `plugins = ["typescript"]` stop Bun from adding its own default warnings.
- Known differences from `deno lint` (compared with all ignores stripped, ~1150 diagnostics): Deno's `no-empty`
  on an empty setter body and `camelcase` on an object key are not reported by Bun. Bun's plugin port also flags
  optional calls like `iter?.next?.()`, which Deno's AST version of the plugin missed.
- `overrides[].files` globs are relative to the config file and, for `jsPlugins` rules, only matched with a `**/`
  prefix; hence two runs instead of one config with an override.
- Directive hygiene (beyond what Deno checked): `unicorn/no-abusive-eslint-disable` (a directive must name its rules,
  Deno's `ban-untagged-ignore`), `bun/consistent-directive-prefix`, and the local `require-disable-reason`
  (`// eslint-disable-next-line rule -- why`): every directive carries a reason, and `tools/lint.js` fails on one
  without.
