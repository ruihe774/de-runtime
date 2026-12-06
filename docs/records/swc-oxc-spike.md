> Spike record (2026-12-01, aarch64 Linux, rustc 1.100.1): should the `swc`
> stack behind vendored `deno_ast` be upgraded to latest `swc`, or replaced
> with `oxc`? The spike scripts are persisted in `docs/swc-oxc-spike/`
> (see its `README.md` for how to re-run them); generated artifacts
> (copied crates, build outputs) were throwaway. Reproduction notes at
> the end.

# Migrating deno_ast off its old swc deps: latest swc vs oxc

**Verdict: prefer `oxc`, but as a small shim for what de-runtime actually
uses — not as a 1:1 port of `deno_ast`. Upgrading to latest `swc` is also
breaking, is blocked on a second vendored-style dependency (`dprint-swc-ext`),
and buys nothing that stays current: it re-enters the same per-crate major
churn that made the current pins "old" within a year.**

**Status / decisions after review (2026-12-01): no migration today — this
file is the decision record for doing it later. When it is done: (i)
decorator handling must be configurable in the shim (see Blockers 1–2);
`Ecma`-decorator lowering in oxc is a requirement to verify at that time,
not an optional extra; (ii) exact diagnostic wording is *not* a
requirement (Blocker 3, downgraded); (iii) emit-option migration beyond
what the call sites use is deferred (Blocker 4); (iv) the trigger is oxc
shipping standard-decorator lowering (tracking issue
`oxc-project/oxc#9170`, checked via `gh` below) — the migration is done
when that ships, not before.**

## What is actually old, and what uses it

- `vendor/deno_ast` is `0.53.3`, the latest upstream release (2026-07-09);
  there is no newer `deno_ast` to vendor. Its pins are the Nov-2025 swc
  generation (`swc_ecma_parser 27.0.7`, `swc_ecma_ast 18`, `swc_common 17`,
  transforms `30`–`33`, codegen `20`). Latest swc (2026-11-20/23) is
  `swc_ecma_parser 48.1.0`, `swc_ecma_ast 31`, `swc_common 28`, transforms
  `52`/`58`, codegen `34` — i.e. ~20 major releases behind in a year.
  `docs/old-deps.py` accordingly reports the 23 `swc_*` crates at 1.0–1.5 y.
- de-runtime's real surface is tiny. Workspace `deno_ast` is used with
  features `transpiling` (+ `visit` in `cli`) only, from exactly three call
  sites:
  - `cli/loader.rs`: `parse_module` + `ParsedSource::transpile`
    (`TranspileOptions { decorators: Ecma, .. }`, `EmitOptions { source_map: Separate }`);
  - `cli/import_permissions.rs`: `ParsedSource::program()` + a swc `Visit`
    walk collecting literal ``import("…")`` / ``import(`…`)`` specifiers;
  - `runtime/transpile.rs` (feature `transpile`): same parse+transpile for
    extension sources, `ImportsNotUsedAsValues::Remove`, `Separate`/`None`
    source maps. (`libs/core` depends on `deno_ast` only in dev-dependencies.)
- Everything else in `deno_ast` (12,402 LOC: `cjs_parse`, `scopes`, `lexing`,
  `exports`, `text_changes`, `type_strip`, JSX *precompile*, the bundler /
  compat / view features, …) is compiled out or unused here. Any plan that
  ports or upgrades all of it is paying for dead surface.
- Rolldown (built on oxc) is already trusted in-tree for minification
  (`runtime/transpile.rs`, pinned `rolldown@1.2.7` via npm).

## Spike A: bump vendored deno_ast to latest swc

Copied `vendor/deno_ast` to a scratch dir (script:
`docs/swc-oxc-spike/bump-swc.py`), bumped all 23 `swc_*` deps (and
`dprint-swc-ext 0.26 → 0.28`) to latest, `cargo check --features transpiling`:

| Attempt | Result |
|---|---|
| All latest (`parser 48`, `ast 31`, `common 28`, …) | **85 errors**, does not compile |
| Parser-side aligned to `dprint-swc-ext`'s generation (`parser 47`, `ast 30`, `common 27`, `atoms 10`, `lexer 46`), rest latest | **57 errors**, does not compile |

Why so many, in order of importance:

1. **There is no coherent "latest" set while `dprint-swc-ext` is in the
   tree.** `deno_ast` re-exports and is typed against `dprint-swc-ext`
   (`lib.rs`: `pub use dprint_swc_ext::common::*`, `swc::{atoms,common}` via
   dprint; `SourceTextInfo`/`SourceRange`/… in 5 files, 19 references, plus
   the `view` feature). Latest `dprint-swc-ext 0.28.1` (2026-11-07) pins
   `parser ^47 / common ^27 / atoms ^10 / ast ^30 / lexer ^46` — one
   generation behind latest swc — while latest transforms/codegen/utils
   require `ast 31 / common 28`. Cargo therefore builds **two generations of
   `swc_common`/`swc_ecma_ast`/`swc_atoms` at once**, and most errors are
   that split surfacing: 50× `E0308` + most `E0277` in the naive attempt
   ("expected `swc_common::Span`, found
   `dprint_swc_ext::swc::swc_common::Span`",
   `SingleThreadedComments: Comments is not satisfied`, …), spread over
   `transpiling/mod.rs`, `transpiling/jsx_precompile.rs`, `emit.rs`,
   `parsing.rs`, `parsed_source.rs`, `exports.rs`, `diagnostics.rs`,
   `lexing.rs`. Fixing this means dropping or forking `dprint-swc-ext` and
   reimplementing its `common` text/span types — before any real API work.
2. **Genuine API churn underneath** (visible once the split errors are
   discounted, exact count not isolable until (1) is done):
   `typescript::Config` gained a required `flow_syntax` field;
   `swc_atoms::Wtf8Atom` lost `.lines()`/`.as_ref()` and `Atom → Wtf8Atom`
   conversions appeared in `jsx_precompile.rs`; `fold_*`/`visit_mut_*`
   signature changes in `transpiling/transforms.rs`; codegen/source-map
   argument changes in `emit.rs`. Expect several days of cascade-fixing
   across ~7 files for the `transpiling` feature alone, more if the other
   features are kept compiling.
3. This repeats: swc ships breaking majors per crate on its own cadence, so
   "latest" is a treadmill, and upstream `deno_ast` (still swc-based, latest
   release already pinned a year-old generation) will not do it for us.

## Spike B: oxc prototype for the used surface only

One spike crate (`docs/swc-oxc-spike/compare/`, ~250 lines) implementing the
three call sites on `oxc 0.161.0` (`oxc_allocator/parser/span/ast/
ast_visit/semantic/transformer/codegen`, all one lockstep version):
arena parse → `SemanticBuilder` → `Transformer` (TypeScript + JSX +
decorators) → `Codegen` with source map; plus an `oxc_ast_visit` walk for
dynamic imports. Corpus was drawn from `deno_ast`'s own transpile tests and
this repo's usage; emitted code was re-parsed and, for decorators, executed
with `target/debug/de-runtime` and `node`.

| Case | swc (current) | oxc 0.161 | Notes |
|---|---|---|---|
| Types, interfaces, `as`/`satisfies`, type-only import elision | ✅ | ✅ | equivalent output |
| `enum` + `namespace` | ✅ | ✅ | near-identical emit, source maps 283 B vs 281 B |
| Constructor parameter properties, `declare` | ✅ | ✅ | |
| JSX classic (`React.createElement`) | ✅ | ✅ | |
| JSX automatic (`react/jsx-runtime`) | ✅ | ✅ | incl. `@jsxImportSource` pragmas (supported in oxc `jsx/comments.rs`) |
| `export = x` (`.cts`) | ✅ | ✅ | both emit `module.exports = x` |
| `import fs = require('fs')` in an ESM context | ⚠️ leaves `import =` (invalid JS) | ⚠️ lowers to `require` + keeps `export` | neither is a path de-runtime exercises (`ModuleKind::Cjs` conversion lives in deno_ast); recheck if porting |
| Dynamic-import finder, `import("./a")`, ``import(`./b`)``, `import(x)` | finds `./a` (prod code also finds no-substitution templates) | finds `./a` | template-with-no-expressions case is the same small addition on `ImportExpression.source` (`TemplateLiteral`) |
| **TC39 decorators (`Ecma`)**, `tests/smoke/decorators.ts` | ✅ lowered (`applyDecs2203R` helpers inlined); runs: prints `decorator class Greeter` / `hello` | ❌ **preserved verbatim** (`@logged class Greeter …`); `de-runtime run` and node both fail `SyntaxError: Invalid or unexpected token` | **blocker**, see below |
| Legacy TS decorators | ✅ inlined helpers | ⚠️ lowered, but emits `import _decorate from "@oxc-project/runtime/helpers/decorate"` | oxc `HelperLoaderMode`: `Runtime` (this, default) needs an `@oxc-project/runtime` package we don't have; `Inline` is "not currently implemented"; `External` assumes a `babelHelpers` global. Not used by our call sites (`Ecma` in cli, `None` in runtime) but is public `deno_ast` API |

### Performance (release, same machine, parse+transform+emit+source map)

Synthetic 491,120-byte TS input (2,000 interface/enum/class/function units),
20 iterations each:

| | ms/iter | throughput |
|---|---|---|
| swc via current `deno_ast` | 55.5 | 8.8 MB/s |
| oxc prototype (incl. semantic build) | 7.8 | 62.8 MB/s |

~**7× faster** on this corpus. Caveat: synthetic and decorator/JSX-light;
treat as "oxc is substantially faster", not a promised factor for real
modules. Dependency tree for a minimal crate: oxc stack 108 unique crates
vs 164 for `deno_ast[transpiling,visit]` (23 `swc_*` crates in the current
lockfile, 0 `oxc_*`); clean release build time was a wash (18.8 s vs 16.5 s).

## Blockers and gaps for oxc, ranked

1. **Decorator handling must be configurable — and in oxc 0.161, `Ecma`
   decorators cannot be configured at all.** Which proposal "decorators"
   means here (review question): `deno_ast`'s `Ecma` mode is the
   **TC39 decorators proposal (`proposal-decorators`, Stage 2.7), in its
   2022-03 version** — `transpiling/mod.rs` lowers it with swc's
   `proposal::decorator_2022_03::decorator_2022_03()` (helper
   `applyDecs2203R`), and the decorator receives `(value, context)` with
   `context.kind`/`name`/`addInitializer` as in `tests/smoke/decorators.ts`.
   It is **not** `proposal-decorator-metadata` (the separate Stage 3
   proposal): that one only adds the metadata object. The 2022-03 iteration
   bundled that metadata into the main proposal, and swc's helper still
   emits it (`context.metadata`, `Symbol.metadata` via
   `defineMetadata` in the testdata output), metadata having since been
   split out into the Stage 3 proposal — so a replacement must preserve
   that observable behaviour too, but metadata is the subsidiary piece,
   not the thing being lowered. Likewise, `oxc_parser`'s docs advertising
   "Stage 3 Decorators" (linked to `proposal-decorator-metadata`) describe
   *parsing* the syntax, which oxc then preserves — not lowering it.
   (Earlier wording in this file that said
   "2023-11 semantics" was wrong: swc's crate *has* a `V202311` version,
   but `deno_ast` does not select it.)
   Requirement (review decision): the replacement API keeps `deno_ast`'s
   configurability —
   `DecoratorsTranspileOption::{None, Ecma, LegacyTypeScript { emit_metadata }}`
   (`cli` selects `Ecma`, `runtime` selects `None` today, and user code can
   contain either semantics). Rechecked against the oxc 0.161 source: the
   only knob is `TransformOptions.decorator: DecoratorOptions { legacy: bool,
   emit_decorator_metadata, strict_null_checks }`, mapped internally to
   `DecoratorMode::{Legacy, Preserve}` — `legacy: false` means "leave
   standard decorators in the output", there is no `Ecma` (2022-03
   proposal-decorators) lowering mode. The Babel-compat `proposal-decorators`/`syntax-decorators`
   `version: String` option is parsed (`options/babel/plugins.rs`) but
   never read anywhere else, and `proposals/options.rs` states "Currently
   no proposals are configured here". So oxc *should* have `Ecma`-decorator
   support for this migration to be complete, but as of 0.161 it does not;
   recheck upstream first when the migration is done (later, not today).
   Until then this is a gating gap, not something to design around by
   silently dropping a decorator mode. de-runtime's CLI path explicitly
   selects Ecma semantics because leaving decorators in place is rejected by
   V8 (`cli/loader.rs` comment; verified in the spike). That rejection is
   about *our* V8: the tree pins `rusty_v8 152.2.0`
   (`libs/deno_v8/Cargo.toml`), the proposal is still TC39 Stage 2.7
   (tc39.es/proposal-decorators), and although `--v8-flags=--help` lists a
   `--js-decorators` flag ("in progress / experimental"; the old
   `--harmony-decorators` name is not recognised), passing
   `--v8-flags=--js-decorators` (also with `--harmony`) to
   `target/debug/de-runtime run` on a raw `.js` file containing
   `@logged class Greeter {}` still gives `SyntaxError: Invalid or
   unexpected token` — the flag does not enable decorator parsing in this
   build, and Stage-2 experimental semantics would in any case be a moving
   target vs the versioned 2022-03 semantics swc lowers to. (`eval` appears
   to accept decorators only because its virtual module is `$deno$eval.mts`,
   i.e. swc transpiles it first.)
   *How niche is it? Runtime-support check (2026-12-01, test files in
   `docs/swc-oxc-spike/decorators/`: class/method/field/`accessor` decorators,
   replacement, `addInitializer`, context keys):* **Node v24.22.3 (fnm):
   no** — `SyntaxError` for `.mjs`/`.cjs`, and `--js-decorators` does not
   enable parsing. **Chromium 156: no** (also with
   `--js-flags=--js-decorators`); **Firefox 161 (headless): no**; Deno and
   de-runtime on raw `.js`: no (above). **Bun 1.4.6: yes** — all test
   cases ran, context keys
   (`access,addInitializer,kind,metadata,name,private,static`) match
   swc's 2022-03 output exactly, and with `Symbol.metadata` polyfilled
   first, class metadata is reachable just as in the swc output (Bun does
   not predefine `Symbol.metadata`; V8 does). *2022-03 or 2023-11?* The
   context-keys check alone does not distinguish them (that part of the
   earlier spike was inconclusive); a second probe
   (`docs/swc-oxc-spike/decorators/probe2.mjs`, with Babel 7
   `@babel/plugin-proposal-decorators` run at both versions as the
   reference) does, on two crisp axes: Babel **2022-03** passes
   `metadata=undefined` in the context and gives **field** decorators
   `addInitializer=undefined`, while Babel **2023-11** passes
   `metadata=object` and `addInitializer=function` for fields (whose
   initializer then runs with the instance as `this`). **Bun matches
   2023-11 on both axes** (and on field-initializer `this`), so Bun is
   using 2023-11 semantics. Notably swc — despite the `2022_03` name —
   also matches 2023-11 on both axes; the only divergence found was its
   field `addInitializer` running with `this=undefined` instead of the
   instance, which 2023-11 (Babel/Bun) gets right. But Bun's support is its
   built-in *transpiler* lowering to `bun:wrap` helpers
   (`__decorateElement`/`__decoratorStart`/`__runInitializers`, shown by
   `Bun.Transpiler`), not JavaScriptCore: `eval`/`new Function` with
   decorator syntax still `SyntaxError` in Bun. So: **native engine
   support is nil everywhere tested, yet the feature is not unsupported
   in practice — every runtime that runs it (Deno/de-runtime for TS, Bun
   for JS+TS) does so by transpiling**, which is also how the wider
   ecosystem (Babel/swc/esbuild) ships it. "Niche" is therefore accurate
   about standardisation status (Stage 2.7, no native implementation),
   but dropping the lowering would still diverge from Deno and Bun for
   TS user code and break `tests/smoke/decorators.ts`; in de-runtime the
   exposure is already bounded to TS/TSX modules, since `.js` modules are
   not transpiled and fail today.
   *Upstream status (`gh issue view 9170 --repo oxc-project/oxc`,
   2026-12-01):* **OPEN** (created 2025-02-17, last body update
   2026-11-18, milestone "Compiler Q2" — due 2026-06-30, already passed;
   no assignee). History matters for how much to trust "soon": the
   maintainers explicitly held off in Oct 2025 ("we don't have the
   bandwidth to catch up", spec instability, test262 PR 4103 as the
   deciding conformance source), and were still saying that in Mar 2026 —
   but @Boshen then took it up (Mar 2026), and by Nov 2026 the work is
   real and close: preparatory PRs **merged** 2026-11-19 (conformance/
   exec test infra #27784, standard-decorator runtime helpers #29447,
   preserved-class fix #29748), with a non-draft 4-PR stack open and
   updated 2026-11-30 — #29749 (`accessor` lowering, 1/4, currently
   conflicting), #29750 (member/class `@dec` lowering, 2/4), #29751
   (class-replacing decorators, 3/4), #28882 (lower by default at a
   concrete target, 4/4). That stack is also the configurability answer:
   opt-in `decorator: { lower: true }` in 1/4, then in 4/4
   `lower: false` preserves and `legacy: true` takes precedence, and
   Babel-compat accepts `proposal-decorators` with version `"2023-11"`.
   One caveat and one non-caveat before treating "shipped" as
   "unblocked": (a) *not a blocker* — the stack implements **2023-11**
   semantics whereas `deno_ast`/swc names its mode **2022-03**. That is a
   deliberate, welcome breaking change, not a gate: 2023-11 is the newer,
   consensus semantics, it is what Bun (probe above) and Babel's
   recommended default already ship, and empirically swc's `2022_03`
   already agrees with 2023-11 on the distinguishing axes (context
   `metadata`, field `addInitializer`) — the version bump even fixes
   swc's field-initializer `this` divergence. The acceptance corpus
   (`tests/smoke/decorators.ts`, metadata reachability via
   `Symbol.metadata`, initializer ordering) is re-run at migration time
   to *document* the intentional behaviour changes (a CHANGES.md entry),
   not to block on byte-identical decorator output; (b) the actual
   remaining technical item — in `Runtime` helper
   mode the lowered output imports `decoratorStart`, `decorateElement`,
   `runInitializers`, `decoratorMetadata`, … from `@oxc-project/runtime`
   (the merged #29447), so the helper-delivery problem of Blocker 2
   applies to standard decorators too — the shim must bundle/inline those
   helpers or map that specifier to an internal module, never emit a bare
   `@oxc-project/runtime` import into user modules. Decision (review):
   **do the migration when this ships** — i.e. when the stack is merged
   and in a released oxc version old enough to satisfy
   `global-min-publish-age` — and re-run the Spike B corpus then.
   Options if it slips and an interim step is forced:
   (a) hybrid — parse with oxc, walk for `Decorator` nodes, fall back to the
   swc path for those (rare) modules. Acceptable as an interim step only;
   swc is deleted when configurable `Ecma` lowering exists, not before;
   (b) write the 2022-03 decorator lowering on oxc AST ourselves (the swc
   output for one class decorator is ~300 lines of helpers — do not);
   (c) wait for/track oxc upstream (preferred, given the migration is
   deferred anyway).
2. **Legacy decorators: also must stay configurable, including helpers.**
   Same review decision as (1): `LegacyTypeScript { emit_metadata }` is not
   dropped silently. In oxc this mode exists, but its helper delivery is
   itself a configuration problem (table above): default `Runtime` mode
   imports `@oxc-project/runtime`, which de-runtime cannot resolve;
   `External` assumes a `babelHelpers` global; `Inline` is unimplemented.
   The shim must therefore make helper mode an explicit choice — inlined or
   bundled helpers owned by de-runtime — and never emit an
   `@oxc-project/runtime` import by default. This is part of the same
   "decorators are configurable" requirement as (1), not a separate
   nice-to-have.
3. **Error/diagnostic shape — exact wording is *not* required** (review
   decision, downgraded from blocker). `deno_ast::ParseDiagnostic`/
   `TranspileError` are wrapped as JS errors (`runtime/transpile.rs`) and
   stringified in `cli/loader.rs`; the replacement only owes an actionable
   diagnostic — message, specifier, position/span, ideally a source
   snippet — which `OxcDiagnostic` already provides. Adapting to its
   rendering and updating any smoke/harness/specs expectations that assert
   old swc phrasing is acceptable and expected; do not spend effort
   reproducing swc's exact sentences.
4. **Emit options subset — migrate later, not today** (review decision).
   Only `Separate`/`None` source maps and default formatting are used; oxc
   codegen covers both (source-map sizes matched swc's within a few bytes
   on the corpus). `Inline`, `source_map_base`, `source_map_file`,
   comment-preservation details and deno_ast's inline-source-map newline
   edge case are out of scope for the first migration and are only ported
   if a call site ever needs them.
5. **Not ported, by design:** JSX precompile, `var_decl_imports`,
   `verbatim_module_syntax` (maps to oxc `only_remove_type_imports` if ever
   wanted), CJS analysis, scopes, lexing. These are `deno_ast` features
   de-runtime never enables; dropping them shrinks the shim to roughly the
   250-line prototype plus options/diagnostics/tests.
6. **Version-age rule:** `oxc 0.161.0` was published 2026-11-30; this
   repo's `global-min-publish-age = "3 days"` rejects it until 2026-12-03
   (cargo, run from the repo, suggests `0.160.0`). First in-tree pin is
   therefore `0.160.x`, or wait two days. The spike resolved 0.161 only
   because it ran outside the repo's cargo config.
7. **Pre-1.0 churn:** oxc is `0.x` with lockstep versions — one bump line,
   but breaking API changes per minor are expected (our touched surface is
   ~8 crates / ~120 lines of core pipeline, so a bump is an afternoon-scale
   event, unlike 23 independently-versioned swc crates). swc's treadmill
   (Spike A) is the alternative.

## Recommended path (when the migration is done — later, not today)

0. Gate (the agreed trigger): the #9170 stack (above) is merged and in a
   released oxc version old enough to satisfy `global-min-publish-age`,
   exposing configurable standard-decorator lowering
   (`decorator: { lower, legacy }`, not just `legacy: bool` →
   `Legacy`/`Preserve`). Until then, wait; if an interim step is forced,
   ship the hybrid in step 2 with the swc tail explicitly kept. When the
   gate opens, re-run the Spike B corpus before writing the shim,
   documenting the intentional 2022-03 → 2023-11 behaviour changes
   (Blocker 1, caveat (a), not a blocker) and settling helper delivery
   (caveat (b)) — and re-pin versions (the 0.161
   min-publish-age note in Blocker 6 will have expired).
1. Add a small internal crate (e.g. under `libs/` or replacing
   `vendor/deno_ast` in `[patch.crates-io]`) exposing only the used API:
   `MediaType` (re-export), `parse_module`/`ParsedSource` (parse + source
   text + a dynamic-import-specifier walk instead of raw `program()`/swc
   `Visit`), `transpile` with configurable decorators
   (`None`/`Ecma`/`LegacyTypeScript`, per Blockers 1–2),
   `Remove`-imports, classic+automatic JSX, `Separate`/`None` source maps,
   and diagnostics in oxc's own wording (Blocker 3: no exact-wording
   adapter). Port the relevant `deno_ast` transpile tests (its 35 in
   `transpiling/mod.rs`, filtered to the subset) plus
   `tests/smoke/decorators.ts` as acceptance, and update error-message
   expectations rather than matching them.
2. If the gate in (0) is not yet met, ship behind the hybrid fallback in
   (1a): oxc by default, existing vendored `deno_ast`/swc for modules
   containing decorators. Measure how often the fallback fires in
   smoke/harness/specs; delete swc only when configurable `Ecma` lowering
   exists in oxc — accepting preserved-decorator `SyntaxError` as the
   final state is not an agreed outcome.
3. Do **not** spend the effort on Spike A's full latest-swc upgrade as the
   end state. If a stopgap is needed before (1) lands, a coherent
   one-generation bump aligned to `dprint-swc-ext 0.28`'s pins
   (parser 47 / ast 30 / common 27) is the cheaper variant — untested here;
   expect backtracking transform versions to match `ast 30`.

## Pioneer branch (`oxc`, started 2026-12-02)

The migration is implemented ahead of the gate on the `oxc` branch, which is
**not to be merged** until oxc releases standard-decorator lowering.

- `libs/transpile` (`de_transpile`, oxc 0.161.0) replaces `deno_ast`;
  `vendor/deno_ast` and all `swc_*` crates are gone from the tree.
- `Decorators::Ecma` (the CLI's mode) rejects any module containing a
  decorator with "TC39 decorators are not supported by this build …" at the
  first one; `Decorators::Preserve` (extension sources) leaves them.
  `LegacyTypeScript` is left out.
- Auto-accessors (`accessor x = 1`, same proposal, also not parsed by V8;
  swc lowered them) are rejected the same way under `Ecma`.
- `tests/smoke/transpile/` is a behaviour corpus validated against the last
  swc build; `tests/smoke/run.sh` expects the decorator and auto-accessor
  errors for now.

Behaviour changes vs the swc pipeline found in review (2026-12-02; for the
`CHANGES.md` entry at merge time):

- Class fields are initialised before parameter properties are assigned
  (TypeScript's `useDefineForClassFields` order): `class D { a = this.b;
  constructor(public b = 5) {} }` gives `a === undefined` (swc: `5`).
- JSX pragmas: `// @jsx h` line comments are honoured (swc ignored them);
  `@jsxRuntime classic` overrides `@jsxImportSource`; only pragmas before the
  first statement count (swc also read later ones). `@jsx`/`@jsxFrag` with
  the automatic runtime is still an error, as upstream.
- `export =` in a `.ts` module emits `module.exports` (ESM-only hint) instead
  of a V8 `SyntaxError`; a leading BOM no longer panics.
- Diagnostics use oxc's wording (`run/duplicate_parse_error` is a known
  failure for that); some invalid TS (e.g. `export` inside a namespace) is
  left to V8 to reject.
- Emitted code prints arrows as `() => {` (visible through
  `Function.prototype.toString`); two stack-frame columns moved (an enum
  member initialiser call, one parameter-property constructor frame), lines
  unchanged.

Before merging:

1. Bump oxc to a release with the #9170 stack; set `Ecma` to lower
   (`decorator.lower`) instead of erroring, and remove the decorator check.
2. Deliver the decorator helpers without an `@oxc-project/runtime` import
   (inline them or map the specifier to an internal module).
3. Restore the `loader: decorators (TC39)` smoke expectation and turn the
   auto-accessor check into a passing one (`tests/smoke/run.sh`), re-run the
   decorator probes above, and record the 2022-03 → 2023-11 change and the
   behaviour changes listed above in `CHANGES.md`.
4. Decide on `LegacyTypeScript` decorators (Blocker 2).
5. Restore `global-min-publish-age = "3 days"` in `.cargo/config.toml`.
6. Remove the pioneer-branch note from `CLAUDE.md`.

The Spike A/B scripts below build against `vendor/deno_ast`: run them from
commit `f32b1bf7a7` (or any commit before the branch removed it).

## Reproduction

- Versions/dates: crates.io API for `deno_ast`, `dprint-swc-ext`, all
  `swc_*`, `oxc*` (2026-12-01); locked versions from `Cargo.lock`.
- Spike scripts are persisted in `docs/swc-oxc-spike/`; its `README.md`
  has the full re-run commands. In short:
- Spike A: `docs/swc-oxc-spike/bump-swc.py [--aligned]` (copies
  `vendor/deno_ast`, bumps the versions as in the table, cargo-checks;
  the error logs are regenerated, not committed).
- Spike B: `docs/swc-oxc-spike/compare/` (`cargo run --release`, `-- bench`,
  `-- dyn`, `-- dump`); `dump` writes `out_*.js` in the cwd, executed with
  `target/debug/de-runtime run` and `node`.
- oxc upstream status: `gh issue view 9170 --repo oxc-project/oxc`
  (state/labels/milestone/comments) and `gh pr view` for #27784, #29447,
  #29748–#29751, #28882 (the standard-decorators stack, 2026-12-01).
- Decorator version probe: `docs/swc-oxc-spike/decorators/probe2.mjs`
  under Babel 7 (`docs/swc-oxc-spike/babel-dec/transform.mjs`, versions
  `2022-03` and `2023-11`), Bun, and swc via `de-runtime run` on a `.ts`
  copy; captured outputs are committed in `decorators/expected/out-*.txt`.
- Runtime decorator support: `docs/swc-oxc-spike/decorators/*.mjs` run
  under `node` (fnm v24.22.3, plain and `--js-decorators`),
  `~/.bun/bin/bun run` (1.4.6, plus `Bun.Transpiler` output and
  `eval`/`new Function` probes), Chromium 156 and Firefox 161 headless on
  `decorators/page.html`, compared against the swc output via
  `de-runtime run` on a `.ts` copy of `keys.mjs`.
- Trees/builds: `docs/swc-oxc-spike/only_swc`, `docs/swc-oxc-spike/only_oxc`
  (`cargo tree --prefix none`, timed `cargo build --release`).

## Follow-up: can memory management move to `oxc_allocator`?

**Verdict: no — not repo-wide. `oxc_allocator` is feasible, and intended,
only inside the future oxc transpile shim (one arena per parse/transpile,
per Recommended path step 1). Do not carry a line item for migrating the
runtime's general memory management to it; the two migrations are
independent, and conflating them would turn the shim into a rewrite of
`libs/core`.**

Survey method: textual occurrence counts (not runtime allocation counts)
over first-party Rust — `cli/ runtime/ ext/ libs/ snapshot/`, 367 `.rs`
files, ~195k LOC, excluding `vendor/` and the test suites. `oxc_allocator`
API as of the spike's pin, 0.161.0 (inspected from the registry source;
the main workspace `Cargo.lock` has zero `oxc_*` crates today).

### Heap use in this repo

| Type | Occurrences (files) | Where it concentrates |
|---|---|---|
| `String` | 1987 (184 f) | everywhere; `libs/core` 530, `ext/web` 307, `ext/crypto` 262 |
| `Vec<`/`Vec::` | 414 (97 f) | `libs/core` 106, `ext/web` 76, `libs/http_h1` 50 |
| `Box<` | 287 (84 f) | `libs/core` 182 — largely `Box<dyn Error/Future/FnOnce>` (~260 `dyn`/`Pin<Box>` sites in total) |
| `HashMap` / `HashSet` / `BTreeMap` | 171 / 29 / 50 | `libs/core` module/inspector maps |
| `Rc<` | 727 (77 f) | `ext/*` 433 (mostly the repeated `Rc<RefCell<OpState>>` op pattern), `libs/core` 251 |
| `Arc<` | 252 (58 f) | workers, inspector, `Arc<Mutex<…>>` cross-thread state |
| `Bytes`/`VecDeque` / `SmallVec` / `IndexMap` | 354 / 61 / 10 | http/io buffers |

The dominant patterns are architectural, not incidental:

- **Shared, mutable, long-lived state:** `ResourceTable =
  BTreeMap<ResourceId, Rc<dyn Resource>>` (`libs/core/io/resource_table.rs`),
  module maps holding `v8::Global<Module>`, `Rc<RefCell<OpState>>` in
  nearly every op, `Arc<Mutex<…>>` for workers/inspector. These live as
  long as the isolate.
- **`'static + Send` async:** `Pin<Box<dyn Future>>`, tokio tasks,
  `Box<dyn FnOnce>` callbacks (`libs/core/{event_loop,tasks,reactor*}.rs`)
  must outlive any call frame and cross threads.
- **RAII/`Drop` ownership:** files, sockets, processes, V8 handles are
  cleaned up per object, on drop, at unpredictable times.
- **Boundary-owned data:** `String`/`Vec<u8>`/`Bytes` flowing Rust ↔ V8
  via `serde_v8`, and network/crypto buffers that are resized and escape
  into other tasks.

### What `oxc_allocator` 0.161 offers — and its hard constraints

- `Allocator`: a bump arena over exponentially growing chunks.
  `alloc(val) -> &mut T`, `alloc_str -> &'alloc str`, `alloc_slice_copy`,
  `alloc_layout`; `reset()` keeps the largest chunk for reuse. Interior
  `Cell` cursors make it usable through `&Allocator` and movable to
  another thread (`Send`) but not shareable across threads (`!Sync`);
  `AllocatorPool` (feature `pool`) covers multi-thread reuse.
- Arena ports of std types: `Box<'alloc, T>`, `Vec<'alloc, T>`,
  `HashMap<'alloc, K, V, FxBuildHasher>` (hashbrown), `HashSet`, and
  `StringBuilder<'a>` — note there is **no arena `String`**; strings are
  `&'alloc str` / `StringBuilder`. `CloneIn`/`FromIn`/`TakeIn` copy data
  between arenas or across the arena boundary.
- Constraints, compile-time enforced: **no `Drop` types** may be
  allocated (a const assert on `needs_drop`, so nothing containing a std
  `String`/`Vec`/`Box`, a `File`, or a V8 handle); everything is
  `'alloc`-bounded and freed in bulk at `reset()`/drop; there are **no
  `Rc`/`Arc`/`VecDeque`/`Bytes` equivalents**.

### Mapping, and why repo-wide migration fails

| Our usage | Arena analogue | Feasible? |
|---|---|---|
| oxc AST in the transpile shim (the 3 call sites: `cli/loader.rs`, `cli/import_permissions.rs`, `runtime/transpile.rs`) | native — the AST is born in the arena | Yes; already proven by Spike B (per-parse `Allocator::default()`) |
| Transient scratch in one synchronous computation (temp vecs, string building) | `Vec::new_in`, `StringBuilder`, `alloc_str` | Case-by-case only, where profiling shows allocation heat; output copied out at the boundary can erase the win |
| `Rc<RefCell<OpState>>`, `ResourceTable`, module/inspector maps | none (no refcounting, no `Drop`, `'alloc`-bounded) | No |
| `Arc<Mutex<…>>`, tokio futures, worker state | none (`!Sync`, not `'static`) | No |
| `Box<dyn Future/Error/Resource>` | `Box<'alloc, dyn …>` syntactically | No in practice — lifetime-bounded and `Drop`-forbidden; cannot sit in `'static` op/resource registries |
| `String`/`Vec<u8>`/`Bytes` crossing the V8/network boundary | `&'alloc str`, arena `Vec` | No — the data must escape the arena, so conversion copies anyway |

Two points that close the question:

1. `oxc_allocator` is **not a `#[global_allocator]`** that can slide
   under existing std types. Migrating means changing types
   (`Vec` → `Vec<'alloc, _>`), threading an `&Allocator` and a lifetime
   through every constructor and signature, and giving up parts of the
   std trait surface — 84–184 files *per type*, including `deno_core`'s
   public API (`OpState`, ops, resources).
2. For isolate-lifetime state there is no reset point, so an arena
   there only grows — strictly worse than the global allocator it would
   replace. The arena pays off exactly where allocations are numerous,
   short-lived, `Drop`-free and single-threaded per task, which in this
   repo is the transpile pipeline and little else.

### Recommendation

1. When the oxc shim is built (Recommended path step 1), scope the
   arena to it: create/reuse one `Allocator` per parse+transpile, let
   the AST/semantic/transform live and die in it, and return owned
   `String`/source-map across the shim boundary (Spike B's
   `oxc_transpile` already does this). Reuse via `reset()` in the
   loader, or `AllocatorPool` if transpilation is ever parallelised.
   Never let `'alloc` leak into the shim's public types.
2. Keep std memory management (`Rc`/`Arc`/`Box<dyn …>`/`Bytes`)
   everywhere else; it is load-bearing for the async, multi-isolate,
   RAII design.
3. Revisit only with profile data: a future short-lived,
   single-threaded, `Drop`-free subsystem (e.g. a lint/format-style
   pass over source text) would be a candidate for a local arena.
   Nothing in this survey qualifies today.
