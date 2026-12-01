# Smell review — Phase 0 baseline

- Repo: `/mnt/workspace/de-runtime`, branch `smell-review`, HEAD `0e221e7f86`.
- Date: 2026-12-01.
- Status: in-progress review artifacts, not a `docs/` record. Per the maintainer, everything under `docs/` is
  historical and is used here as evidence only, never as a constraint.

## Supported build graph

- Workspace members: `cli` (`de-runtime`), `snapshot`, `libs/ops/compile_test_runner`, `tests/util/server`.
  Default members: `cli`, `snapshot`.
- Shipped entry points: `de-runtime run`, `de-runtime eval` (plus `--help` / `--version`). No other subcommands.
- Crates under review: `cli/`, `runtime/` (incl. `features`, `permissions`, `subprocess_windows`),
  14 `ext/*`, `libs/{core,deno_v8,http_h1,inspector_server,maybe_sync,ops,serde_v8}`, `snapshot/`,
  8 `vendor/*` crates.
- Divergence size: 243 commits ahead of `upstream/main`; the raw diff is deletion-dominated
  (647k insertions / 1.4M deletions over 19k files), so the diff is a removal record, not a review surface.

## Review populations

1. **Fork-authored** code (`cli/`, `snapshot/`, runtime bootstrap, fork edits).
2. **Fork-modified upstream** code (the real divergence surface).
3. **Retained-but-unreachable** upstream code: reachable only through `pub`, dead `cfg`, or deleted tooling.

Verbatim retained upstream code is out of scope unless a fork change made it wrong or unreachable.

## Out of scope / do not churn

- `vendor/` crates with no local edit; vendored test suites (`tests/specs`, `tests/wpt/suite`,
  `tests/util/std`, `tests/testdata`).
- The `oxc` / `deno_ast` migration surface (`docs/swc-oxc-spike*`, `vendor/deno_ast`, `runtime/transpile.rs`).
- Style already gated by rustfmt/clippy; macro-generated `allow`s in `libs/ops`/`libs/core`.
- Deliberate identity choices: `deno_*` crate names, no Node compat, AWS-LC only, run/eval only.

## Smell definition (applied in `findings.md`)

A smell is code whose maintenance cost exceeds its value given this build graph and identity. Three gates:
reachable (shipped path, test path, or documented future path), owned (fork-added or fork-modified; verbatim
upstream only if now unreachable/wrong), actionable (a concrete cheaper state exists). Six triage questions:
reachable? owned? encodes a removed feature? duplicated fact? can it fail silently? cheaper equivalent state?
If the last answer is no, it is a note, not a finding.

Severity: **P0** correctness/security, **P1** fork liability (unreachable build weight, broken invariant,
unmarked divergence), **P2** maintainability, **N** intentional divergence worth recording only.

## Verification gates for later batches

`cargo check -p de-runtime`, `cargo clippy -p de-runtime`, `tests/smoke/run.sh [binary]`, and the affected
`tests/harness/run.sh` / `tests/specs_runner/run.sh` subset. Deletions land in isolated batches; no batch
mixes smell classes.
