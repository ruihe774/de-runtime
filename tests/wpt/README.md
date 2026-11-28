# Web Platform Tests (WPT)

de-runtime runs a subset of the [web-platform-tests](https://github.com/web-platform-tests/wpt)
with the runner that Deno uses (`./tests/wpt/wpt.ts`, adapted). Each test page is
served by WPT's Python server, its scripts are bundled and run in a fresh
`de-runtime` process (`./tests/wpt/runner/runner.ts`), and the results are
compared with `./tests/wpt/runner/expectations/`.

## Prerequisites

- `cargo build -p de-runtime` (the debug binary; `DE_RUNTIME=<path>` or
  `--binary=<path>` selects another one).
- [`uv`](https://docs.astral.sh/uv/): the WPT server needs Python 3.11, and the
  first run creates `target/wpt-venv` with it (plus `pyyaml` and `zstandard`).
- The host names `web-platform.test` and its subdomains must resolve to
  `127.0.0.1`. `tests/wpt/run.sh` takes care of it: when they do not resolve it
  binds a copy of `/etc/hosts` with the entries over `/etc/hosts` inside a
  private user + mount namespace (no root needed, only the test processes see
  it). Without user namespaces, add them yourself:

  ```shell
  (cd tests/wpt/suite && ../../../target/wpt-venv/bin/python wpt \
    --venv ../../../target/wpt-venv --skip-venv-setup make-hosts-file) | sudo tee -a /etc/hosts
  ```

Always go through `tests/wpt/run.sh`; it runs `wpt.ts` with the right flags.

## Setup

```shell
tests/wpt/run.sh setup
```

Checks the environment and builds the manifest (`tests/wpt/runner/manifest.json`,
git-ignored). Run it again after the suite is updated.

## Running tests

```shell
tests/wpt/run.sh run --all                      # everything (about 10 minutes)
tests/wpt/run.sh run -- fetch                   # a suite
tests/wpt/run.sh run -- streams/piping/general  # a subdirectory
tests/wpt/run.sh run -- /WebCryptoAPI/getRandomValues.any.html   # one file
tests/wpt/run.sh run -- hr-time fetch/api/basic # several filters
```

Filters starting with `/` match absolute paths, others are prefixes without the
leading `/`. Tests run in parallel across cores, partitioned by top-level
directory. Flags: `--all`, `--quiet` (only failures), `--release`,
`--binary=<path>`, `--json=<file>`, `--wptreport=<file>`, `--no-ignore` (also run
tests marked `{"ignore": true}`).

When `run` finishes it prints a git diff between the expectation files and
what the results would produce, which shows regressions and improvements. The
exit code is non-zero on any unexpected failure *or* on an expected failure
that now passes, so the expectations can only shrink.

## Updating the expectations

```shell
tests/wpt/run.sh update --all
tests/wpt/run.sh update -- hr-time fetch
```

`update` overwrites the expectation files to match the current results; `run`
right after it passes. Review the diff: a test that went from passing to
failing is a regression, not something to record.

`tests/wpt/run.sh prune` drops expectations of tests that are not in the
vendored suite.

## Expectation file format

`tests/wpt/runner/expectations/` has one JSON file per suite (`fetch.json`,
`dom.json`, ...), mirroring the WPT directory tree down to test files. A leaf
is:

| Value                                      | Meaning                                                               |
| ------------------------------------------ | --------------------------------------------------------------------- |
| `true`                                     | All subtests are expected to pass                                     |
| `false`                                    | The entire test file is expected to fail (crash, harness error, etc.) |
| `{"expectedFailures": ["name1", "name2"]}` | These subtests are expected to fail; all others should pass           |
| `{"ignore": true}`                         | Skip this test entirely (override with `--no-ignore`)                 |

## The vendored suite

Upstream Deno keeps the whole WPT repository as a git submodule. This fork is
self-contained, so `tests/wpt/suite/` holds a pruned copy (about 22 MB), made by
`tests/wpt/vendor_suite.py` from a checkout of WPT. The commit is in
`tests/wpt/suite/VERSION`. What is not in it:

- tests of features the fork removed: `css/` except `css/geometry`,
  `service-workers`, `webstorage`, the canvas and the rest of `html/` except the
  parts with enabled tests;
- the legacy multi-byte encoding tests (`encoding/legacy-mb-japanese`, `-korean`,
  `-tchinese`; every test in them is disabled);
- the WebAssembly core spec tests (`wasm/core`, 46 MB). They exercise V8's
  engine, not this runtime; `wasm/jsapi`, `wasm/webapi` and the rest are in;
- the browser-automation parts of WPT's tooling (`wptrunner`, `wave`, docker, ...)
  and the test suites bundled with the third-party Python packages.

The directory is marked `-text` in `.gitattributes`: some files (`.asis`
responses) need their CRLF line endings.

### Updating WPT

```shell
git clone --filter=blob:none --no-checkout https://github.com/web-platform-tests/wpt /tmp/wpt
git -C /tmp/wpt checkout <commit>
tests/wpt/vendor_suite.py /tmp/wpt
tests/wpt/run.sh setup && tests/wpt/run.sh prune && tests/wpt/run.sh update --all
```

Then review the expectations diff. Updating WPT usually changes expectations
for reasons unrelated to the runtime, so do it in a separate commit.

## Differences from upstream's runner

- Python comes from a `uv` virtualenv and `wpt` runs with `--skip-venv-setup`;
  the `/etc/hosts` handling is in `run.sh`.
- The runner starts `de-runtime`, not `deno`; there is no `cargo build` step, no
  CI hash cache and no `--inspect-brk`.
- Test pages are parsed with the vendored `@b-fuze/deno-dom`
  (`tests/util/deno_dom`), the same parser upstream uses.
- Every test process gets its own `DE_RUNTIME_DIR`, so remote modules cached by
  one test are not seen by the next.
