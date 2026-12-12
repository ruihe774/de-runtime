# Curated upstream reproduction corpus

Historical evidence for the **172 reproduced or inconclusive** upstream issues posted in:

- [Non-security tracker #10](https://github.com/ruihe774/de-runtime/issues/10) — 166 issues
- [Security-candidate tracker #11](https://github.com/ruihe774/de-runtime/issues/11) — 6 issues

The 23 upstream issues that did **not** reproduce are intentionally absent because neither tracker includes them. This corpus is research evidence, not an automatically executed test suite.

## Provenance

- Fork commit: `018c61f53a8616e87b35360e75aa2bfce52de8b4`
- Primary binary: `de-runtime 2.9.8+post.4 (implements deno 2.9.8)`, debug build
- Run date: 2026-12-03/04
- Method: original, adapted, or newly written local reproductions with bounded timeouts
- Full structured evidence: `provenance/results.json`
- Full readable report: `provenance/report.md`
- Tracker posting log: `provenance/posting-log.json`

The posted comments use paths such as `cases/<issue>/...` and `artifacts/<issue>/...`; they are the same paths at the root of this branch. This is an orphan branch: it shares no history with `main`, and the Python tools that fetched and posted the results are under `tools/`.

## Layout

```text
cases/<upstream-issue>/       reproduction scripts, fixtures, and local harnesses
artifacts/<upstream-issue>/   captured commands, logs, output, and evidence
provenance/                   full aggregate results and posting metadata
curation-manifest.json        exact copy/omission counts and reasons
```

Five issues have evidence-only artifact directories because their original case directories were empty: `29012`, `34454`, `36910`, `37159`, and `37161`.

## Curation

Compiled and machine-specific files were omitted: runtime/module caches, Python bytecode, generated coverage directories, PID files, OpenSSL request/metadata remnants, Unix sockets, FIFOs, compiled `.so` files, generated benchmark trees, and a dangling Windows-only symlink. The manifest lists every omission and why. Fixture symlinks that resolve within the corpus were preserved. Generated fixtures can be recreated with the recorded setup commands.

No artifact path cited by the structured results is missing. No reproduction file reference is missing after applying the documented omissions. Because this branch is separate from `main`, none of the project's formatters or linters see these fixtures, some of which intentionally contain malformed or non-project syntax.

Self-signed certificates and private keys under some `cases/` directories are **loopback test fixtures only**, not credentials. The corpus contains code intended to demonstrate bugs in a sandboxed runtime; issue text and reproduction code remain untrusted and should not be run blindly.

## Safety

The original run used loopback networking only, bounded timeouts, fresh runtime directories, and no external targets. Security cases were limited probes, not stress or exploit tests. No upstream issue or external repository was modified.

## Later runs

### 2026-12-11 (issues created 2026-12-03 and later)

Binary `de-runtime 2.9.9+post.2 (implements deno 2.9.9), debug build`, fork commit `a18b98f9e5af3c38a98ac595d2cae0cdbb4abbd2`. Five more reproduced issues: `37322`, `37329`, `37330`, `37332`, `37337` (cases, artifacts and `provenance/triage-20261211.json`; `37329` is a security-candidate for tracker #11, the others belong to #10). The same file lists the issues skipped (the fork owner's own, which are presumed already fixed) and those that do not apply to the fork. These five are not counted in the 172 above and are not yet posted to the trackers. `cases/37337/setup.sh` generates the 540 MB fixture; it is not committed.
