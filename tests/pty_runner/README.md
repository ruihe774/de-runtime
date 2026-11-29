# pty_runner

Upstream tests the CLI on a pseudo-terminal with Rust integration tests (`tests/integration/*_tests.rs`,
`.with_pty(|mut console| { console.expect(..); console.write_line_raw(..); })`, driver in `tests/util/lib/pty.rs`).
They are not spec tests, so `specs_runner` cannot run them. This directory ports the ones that apply to this runtime.

```bash
cargo build -p de-runtime
tests/pty_runner/run.sh                    # all
tests/pty_runner/run.sh --filter=_066      # by name substring
tests/pty_runner/run.sh --update-expectations
```

- `ptylib.py` — port of the unix `Pty` driver: `expect`, `expect_all`, `read_until`, `expect_raw_next`, `write_raw`,
  `write_line(_raw)`, `human_delay`, `all_output`; output is ANSI-stripped before matching, as upstream; 500x800 terminal,
  ICANON off, 15 s timeout (30 s when `CI` is set). Also the `[WILDCARD]`/`[WILDLINE]`/`[WILDCHAR]` subset the tests use.
- `tests.py` — the ported tests. Each keeps the name and the expect/write sequence of its upstream test. The fixtures are the
  unchanged files under `tests/testdata/run`; cwd is `tests/testdata`.
- `main.py` — runs them in parallel (each with an empty `DE_RUNTIME_DIR`, `NO_COLOR=1`), retries a failing test up to 3 times
  (upstream marks them `#[test(flaky)]`), and checks `expectations.json` (new failure fails the run, and so does a listed test that
  now passes).

## Not ported (upstream `run_tests.rs` PTY tests)

- `repl`/`eval` based: `file_fetcher_preserves_permissions`, `stdio_streams_are_locked_in_permission_prompt`,
  `permission_prompt_escapes_ansi_codes_and_control_chars`, `prompt_esc_cancel_eval_pty` (no such subcommands).
- Node APIs (`process`, `node:readline`): `node_process_stdin_unref_with_pty`, `process_stdout_*_pty`, `readline_*_pty`, `tty_*_pty`.
- Windows only: `process_stdin_read_unblock`.
- The other files (`repl_tests`, `pm_tests`, `init_tests`, `upgrade_tests`, `fmt_tests`, ...) test subcommands this runtime lacks.
