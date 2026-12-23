#!/usr/bin/env bash
# Smoke tests for the de-runtime binary.
#   tests/smoke/run.sh [path/to/de-runtime]     (default: target/debug/de-runtime)
set -u
start_dir=$PWD
cd "$(dirname "$0")"
# On Windows this runs under Git Bash/MSYS: the binary and everything handed to it must use native (C:/...)
# paths, and MSYS must not rewrite arguments such as --allow-read=/etc into C:/Program Files/Git/etc.
case "$(uname -s)" in
  MINGW* | MSYS* | CYGWIN*) windows=1; export MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*' ;;
  *) windows=0 ;;
esac
# Native form of a path for the runtime (C:/x on Windows, unchanged elsewhere).
native() { if [ "$windows" = 1 ]; then cygpath -m "$1"; else printf '%s' "$1"; fi; }
# A binary given on the command line (or in DE_RUNTIME) is relative to where
# the script was started, which is what the README does (`tests/smoke/run.sh
# target/release/de-runtime` from the repository root); the default is the
# workspace's debug build.
bin=${1:-${DE_RUNTIME:-}}
if [ -z "$bin" ]; then
  bin=../../target/debug/de-runtime
elif [ "${bin#/}" = "$bin" ]; then
  bin="$start_dir/$bin"
fi
# Resolve the directory without GNU realpath's -m (unavailable on macOS),
# allowing the filename to be absent until the Windows .exe fallback below.
BIN="$(cd "$(dirname "$bin")" && printf '%s/%s' "$(pwd -P)" "$(basename "$bin")")"
if [ ! -x "$BIN" ] && [ -x "$BIN.exe" ]; then BIN="$BIN.exe"; fi
if [ ! -x "$BIN" ]; then
  echo "de-runtime binary not found: $bin (build it with 'cargo build -p de-runtime')" >&2
  exit 1
fi
BIN="$(native "$BIN")"
export DE_RUNTIME="$BIN"  # the test harness spawns this binary too
export NO_COLOR=1  # assertions match plain text; CI would otherwise colorize
export DE_RUNTIME_DIR="$(native "$(mktemp -d)")"
VERSION=$(tr -d '[:space:]' < ../../cli/version.txt)  # the Deno version the fork implements
# This directory as the runtime sees it: HERE is a path, HERE_URL a file: URL of it.
HERE="$(native "$PWD")"
if [ "$windows" = 1 ]; then HERE_URL="file:///$HERE"; else HERE_URL="file://$HERE"; fi
pass=0; fail=0; skipped=0
# unix_only <check function> <name> ...: run the check, or skip it on Windows.
unix_only() {
  if [ "$windows" = 1 ]; then
    echo "skip $2 (Unix only)"; skipped=$((skipped + 1))
  else
    "$@"
  fi
}
# linux_only <check function> <name> ...: run the check, or skip it elsewhere
# (it reads /proc).
linux_only() {
  if [ "$(uname -s)" = Linux ]; then
    "$@"
  else
    echo "skip $2 (Linux only)"; skipped=$((skipped + 1))
  fi
}
server_pid=""
cleanup() { [ -n "$server_pid" ] && kill "$server_pid" 2>/dev/null; rm -rf "$DE_RUNTIME_DIR"; }
trap cleanup EXIT

# check <name> <expected exit code> <expected stdout substring> -- <args...>
# (stdin is $STDIN, empty by default)
check() {
  local name=$1 want_code=$2 want_out=$3; shift 4
  local out code
  out=$(printf '%s' "${STDIN:-}" | "$BIN" "$@" 2>&1); code=$?
  if [ "$code" = "$want_code" ] && [[ "$out" == *"$want_out"* ]]; then
    echo "ok   $name"; pass=$((pass + 1))
  else
    echo "FAIL $name (exit $code, want $want_code; want output containing: $want_out)"
    echo "$out" | head -20 | sed 's/^/     | /'; fail=$((fail + 1))
  fi
}

# check_absent <name> <string that must not appear in stdout+stderr> -- <args...>
check_absent() {
  local name=$1 unwanted=$2; shift 3
  local out
  out=$("$BIN" "$@" 2>&1)
  if [[ "$out" != *"$unwanted"* ]]; then
    echo "ok   $name"; pass=$((pass + 1))
  else
    echo "FAIL $name (output contains: $unwanted)"
    echo "$out" | head -20 | sed 's/^/     | /'; fail=$((fail + 1))
  fi
}

check "hello"                    0 "hi"            -- run hello.js
check "web apis"                 0 "ok"            -- run -A web_apis.ts
# C is available on every Unix host; Windows gets its locale from the OS.
LC_ALL=C LANG=C unix_only check "web apis: locale propagation" 0 "ok" \
  -- run -A web_apis.ts en-US-u-va-posix
check "web locks"                0 "ok"            -- run locks.js
check "geometry"                 0 "ok"            -- run geometry.js
check "globals are data properties" 0 "ok"         -- run global_properties.js
check "runtime modules: clone opt-outs, hooks" 0 "ok" -- run -A runtime_modules.ts
check "cppgc constructors require new" 0 "ok"      -- run constructor_requires_new.js
check "unsupported transport is a TypeError" 0 "ok" -- run -A --unstable-net unsupported_transport.ts
check "webtransport datagram options reject NaN" 0 "ok" -- run --unstable-net --allow-net=localhost:1 webtransport_datagram_options.ts
check "webtransport varint boundaries" 0 "ok"    -- run webtransport_varint.ts
check "webtransport datagrams.writable takes any BufferSource" 0 "ok" -- run --unstable-net -A webtransport_datagram_write.ts
check "read into any BufferSource" 0 "ok"        -- run -A read_buffer_source.ts
check "webtransport streams: FIN, reset, release" 0 "ok" -- run --unstable-net -A webtransport_streams.ts
check "console: inspect and formatting" 0 'plain 1 { a: 1 }
s|1|1|1.9
{"a":1}
"x"
"x"
 dropped
%%
%s
ok' -- run console.js
check "deno apis (+exit code)"   3 "ok"            -- run -A deno_apis.ts one two
check "removed apis"             0 "ok"            -- run removed_apis.ts
check "fetch abort after gc"      0 "ok"            -- run -A --v8-flags=--expose-gc fetch_abort_gc.js
check "events"                   0 "main
load
timer
beforeunload
unload" -- run events.js
check "primordials: serialization ignores patched methods" 0 "ok" -- run --allow-net primordial_tamper.js
check "events: load handler throws" 1 "load boom" -- run events_throw.js load
check "events: beforeunload handler throws" 1 "beforeunload boom" -- run events_throw.js beforeunload
check "events: unload handler throws" 1 "unload boom" -- run events_throw.js unload
check "modules/import map/json/data/tsx" 0 "hello ts 42 2 from-import-map data-url <b>x</b>" \
  -- run --import-map=modules/import_map.json modules/main.ts
check "perm: all denied"         0 "ok"            -- run permissions.ts denied
check "perm: read-only"          0 "ok"            -- run --allow-read permissions.ts read-only
check "perm: env scoped"         0 "ok"            -- run --allow-env=HOME permissions.ts env-scoped
check "perm: ignore-read beats -A" 0 "ok"          -- run -A --ignore-read="$HERE/permissions.ts" permissions.ts ignored
check "perm: deny-read beats -A" 0 "=denied"       -- run -A --deny-read="$HERE/permissions.ts" perm_state.js read:"$HERE/permissions.ts"
check "perm: deny-env beats allow-env" 0 "env:HOME=denied" -- run --allow-env=HOME --deny-env=HOME perm_state.js env:HOME
unix_only check "perm: read allow is scoped" 0 "read:$HERE/permissions.ts=granted read:/etc/hostname=prompt" \
  -- run --allow-read="$HERE" perm_state.js read:"$HERE/permissions.ts" read:/etc/hostname
check "perm: revoke clears a grant" 0 "ok"         -- run -A permissions.ts revoke
check "npm: is rejected"         1 "not supported" -- run "data:text/javascript,import 'npm:left-pad'"
check "eval"                     0 "3"            -- eval -p "1 + 2"
check "eval args"                0 "x y"          -- eval "console.log(Deno.args.join(' '))" x y
check "websocket: abort closes cleanly" 0 "ok"       -- run -A websocket_abort.ts
check "websocket: RFC 6455 framing and handshake checks" 0 "ok" -- run -A websocket_protocol.ts
check "built-ins ignore patched globals (WebTransport, WebSocket)" 0 "ok" -- run -A --unstable-net primordials_patched.ts
check "http: raw HTTP/1 serving"  0 "ok"            -- run -A http_raw.ts
check "http: chunked request body backpressure" 0 "ok" -- run -A http_body_backpressure.ts
check "websocket: close() times out without a close frame" 0 "ok" -- run -A websocket_close_timeout.ts
check "websocket: idle timer cancelled on every close path" 0 "ok" -- run -A websocket_idle_timer_exit.ts
check "websocket: a write the peer never reads does not keep the process alive" 0 "ok" -- run -A websocket_stuck_writer.ts
check "websocket: idle timeout closes once" 0 "ok" -- run -A websocket_idle_close_once.ts
check "streams: resource chunks are compact" 0 "ok" -- run -A resource_stream_chunks.ts
check "crypto: key import/export" 0 "ok"            -- run -A crypto_keys.ts
check "crypto: vectors and rejections" 0 "ok"       -- run crypto_vectors.ts
check "crypto: PKCS#8 v2 import" 0 "ok"             -- run crypto_pkcs8.ts
check "test harness selftest"    0 "10 passed, 0 expected failures, 0 unexpected failures" \
  -- run -A ../harness/main.ts --quiet --flags=--enable-testing-features-do-not-use ../harness/selftest_test.ts
check "test ops: exact list by default" 0 "op_set_exit_code
worker: op_set_exit_code" -- run test_ops.js
check "test ops: exact list with --enable-testing-features-do-not-use" 0 "op_pledge_test_permissions op_restore_test_permissions op_set_exit_code
worker: op_set_exit_code" \
  -- run --enable-testing-features-do-not-use test_ops.js
check "test: passing file"       0 "ok | 2 passed | 0 failed | 0 ignored" -- test test_cmd/pass_test.ts
check "test: failures, steps, exit sanitizer" 1 "FAILED | 1 passed | 3 failed | 1 ignored" -- test test_cmd/fail_test.ts
check "test: failure report"     1 "Error: boom" -- test test_cmd/fail_test.ts
check "test: exit sanitizer message" 1 "Test case attempted to exit with exit code: 3" -- test test_cmd/fail_test.ts
check "test: --filter"           0 "running 1 test from" -- test --filter=b test_cmd/pass_test.ts
check "test: --filter matching nothing" 0 "running 0 tests from" -- test --filter=zzz test_cmd/pass_test.ts
check "test: no permissions, no prompt" 1 "Requires read access" -- test test_cmd/perm_test.ts
check "test: --allow-read"       0 "ok | 1 passed" -- test --allow-read test_cmd/perm_test.ts
check "test: the permissions option narrows, and is restored" 0 "ok | 4 passed" -- test --allow-read test_cmd/permissions_option_test.ts
check "test: the permissions option cannot ask for more" 1 "FAILED | 0 passed | 1 failed" -- test --allow-read test_cmd/permissions_escalate_test.ts
check "test: test code cannot reach the permission ops" 0 "ok | 1 passed" -- test test_cmd/hidden_ops_test.ts
check "test: the runner refuses to start under run" 0 "refused: The test runner is only available to de-runtime test" -- run test_runner_hidden.js
check "test: test code cannot reach the runner" 0 "ok | 1 passed" -- test test_cmd/hidden_runner_test.ts
check "test: Deno.test.each, .only.each, .ignore.each" 0 "ok | 4 passed | 0 failed | 1 ignored" -- test test_cmd/each_test.ts
check "test: each names the cases" 0 "adds 2 + 3 = 5 ... ok" -- test test_cmd/each_test.ts
check "test: each names the cases from an object row" 0 "object y #1 ... ok" -- test test_cmd/each_test.ts
check "test: afterEach runs after a failed test, in reverse" 1 "FAILED | 1 passed | 1 failed | 0 ignored" -- test test_cmd/after_each_test.ts
check "test: afterEach runs when beforeEach fails" 1 "cleaned 1" -- test test_cmd/before_each_fail_test.ts
check "test: a failed beforeEach fails the test" 1 "setup failed" -- test test_cmd/before_each_fail_test.ts
check "test: only on a test that --filter leaves out" 0 "ok | 1 passed | 0 failed | 0 ignored" -- test --filter=other test_cmd/only_filter_test.ts
check "test: --filter=/regex/" 0 "running 1 test from" -- test '--filter=/^a$/' test_cmd/pass_test.ts
check "test: --filter=/regex/ selects what matches" 0 "a ... ok" -- test '--filter=/^a$/' test_cmd/pass_test.ts
check "test: an invalid --filter regex selects nothing" 0 "invalid --filter regular expression" -- test '--filter=/(/' test_cmd/pass_test.ts
check "test: an invalid --filter regex runs no test" 0 "running 0 tests from" -- test '--filter=/(/' test_cmd/pass_test.ts
check "test: a directory without test modules fails the whole run" 1 "No test modules found in test_cmd/notests" -- test test_cmd/pass_test.ts test_cmd/notests
check_absent "test: nothing runs after that error" "running 2 tests" -- test test_cmd/pass_test.ts test_cmd/notests
check "test: hooks; only fails the run" 1 "afterAll beforeAll,beforeEach,afterEach" -- test test_cmd/hooks_test.ts
check "test: only fails the run" 1 'Test failed because the "only" option was used' -- test test_cmd/hooks_test.ts
check "test: Deno.exit() ends the file, not the run" 1 "Deno.exit(7) was called" -- test test_cmd/exit_test.ts
check "test: nothing runs on after Deno.exit()" 1 "Deno.exit(5) was called" -- test test_cmd/exit_nested_test.ts
check_absent "test: nothing is reported after Deno.exit()" "ran on after" -- test test_cmd/exit_nested_test.ts
check "test: Deno.exit() at the top level" 1 "Deno.exit(4) was called" -- test test_cmd/exit_top_test.ts
check "test: the files after one that exits still run" 1 "| 2 passed |" -- test test_cmd/exit_test.ts test_cmd/exit_top_test.ts test_cmd/pass_test.ts
check "test: several files, one summary" 1 "FAILED | 3 passed | 3 failed | 1 ignored" -- test test_cmd/pass_test.ts test_cmd/fail_test.ts
check "test: each file is announced" 1 "running 5 tests from $HERE_URL/test_cmd/fail_test.ts" -- test test_cmd/pass_test.ts test_cmd/fail_test.ts
check "test: files do not share state or permission changes" 0 "ok | 2 passed" -- test --allow-read test_cmd/iso1_test.ts test_cmd/iso2_test.ts
check "test: a directory is searched for test modules" 0 "ok | 2 passed" -- test test_cmd/dir
check "test: a directory without test modules" 1 "No test modules found in test_cmd/notests" -- test test_cmd/notests
check "test: a file named twice runs once" 0 "ok | 2 passed" -- test test_cmd/pass_test.ts test_cmd/pass_test.ts
check "test: flags go before the files" 1 "flags go before the test files" -- test test_cmd/pass_test.ts --filter=a
check "test: a file that does not load" 1 "loading the test file" -- test test_cmd/load_error_test.ts
check "test: missing file"       1 "Module not found" -- test test_cmd/missing_test.ts
check "test: no file argument"   1 "missing test file" -- test
check "test: --inspect is rejected" 1 "does not support the --inspect flags" -- test --inspect test_cmd/pass_test.ts
check "test: the file is not read from stdin" 1 "does not read the test file from stdin" -- test -
check "test: Deno.test is a no-op under run" 0 "" -- run test_cmd/fail_test.ts
check "test harness reports failures" 1 "1 passed, 0 expected failures, 4 unexpected failures" -- run -A ../harness/main.ts --quiet ../harness/fixtures/failing.ts
check "flags: none"              0 "undefined undefined a,b" -- run flags.js a b
check "flags: location/unstable" 0 "http://x.test/ function a,b" \
  -- run --location http://x.test/ --unstable-net --no-prompt -q --v8-flags=--expose-gc flags.js a b
check "flags: unknown unstable"  1 "unknown flag"  -- run --unstable-nope flags.js
check "flags: missing --cert"    1 "Failed opening CA file \`does-not-exist.pem\`" -- run --cert does-not-exist.pem flags.js
check "tls: SNI acceptor readiness" 0 "ok" -- run -A tls_sni.ts
check "tls: malformed PEM names the marker" 0 'section end "-----END CERTIFICATE-----" missing' -- eval \
  'try { Deno.createHttpClient({ caCerts: ["-----BEGIN CERTIFICATE-----\nAAAA"] }) } catch (e) { console.log(e.message) }'
check "flags: --allow-ffi is rejected" 1 '`--allow-ffi` is not available: de-runtime does not include FFI' -- run --allow-ffi hello.js
check "flags: --deny-ffi is rejected" 1 '`--deny-ffi` is not available: de-runtime does not include FFI' -- run --deny-ffi hello.js
check "flags: removed unstable feature" 1 "\`--unstable-kv\` is not available: de-runtime does not include Deno KV" \
  -- run --unstable-kv flags.js
check "flags: no-op unstable feature" 0 "undefined undefined" -- run --unstable-temporal flags.js
check "flags: repeated allow lists add up" 0 "read:/etc=granted read:/tmp=granted read:/root=prompt" \
  -- run --allow-read=/etc --allow-read=/tmp perm_state.js read:/etc read:/tmp read:/root
check "flags: repeated deny lists add up" 0 "net:a.com=denied net:b.com=denied net:c.com=granted" \
  -- run -A --deny-net=a.com --deny-net=b.com perm_state.js net:a.com net:b.com net:c.com
check "flags: a bare flag adds nothing to a list" 0 "read:/etc=prompt read:/tmp=granted" \
  -- run -R --allow-read=/tmp perm_state.js read:/etc read:/tmp
check "flags: merged short flags grant both" 0 "read:/etc=granted write:/tmp=granted" \
  -- run -RW perm_state.js read:/etc write:/tmp
check "flags: -A conflicts with --allow-*" 1 "error: --allow-all conflicts with --allow-read" -- run -A -R=/tmp flags.js
check "flags: -A with --ignore-*" 0 "env:HOME=denied env:USER=granted" -- run -A --ignore-env=HOME perm_state.js env:HOME env:USER
unix_only check "flags: non-UTF-8 argument" 0 $'undefined undefined \xef\xbf\xbd' -- run flags.js $'\xff'
check "flags: DENO_CERT" 0 "ok" -- run -A deno_cert.ts
DENO_STARTUP_PHASES=1 check "diagnostics: startup phases" 0 "MainWorker::bootstrap (99_main)" -- run hello.js
check "hint: CommonJS" 1 "de-runtime runs ES modules only: CommonJS" -- run "data:text/javascript,module.exports = 1"
check "transpile: TypeScript's export = is rejected" 1 "\`export =\` is CommonJS" \
  -- run "data:application/typescript,export = 1"
check "transpile: TypeScript's import = require is rejected" 1 "\`import x = require()\` is CommonJS" \
  -- run "data:application/typescript,import fs = require('node:fs')"
check "hint: removed API" 1 "Deno.openKv() is not available: de-runtime does not include Deno KV" \
  -- run "data:text/javascript,await Deno.openKv()"
check "uncaught error: source line, caret, TS position, cause" 1 "error: Uncaught (in promise) Error: boom x 1
  throw new Error(\`boom \${shape.name} \${id}\`, {
        ^
    at fail ($HERE_URL/uncaught.ts:7:9)" -- run uncaught.ts
check "uncaught error: cause chain" 1 "Caused by: TypeError: inner" -- run uncaught.ts
check "workers: nested, shared state" 0 "ready,inner got hello 7 blob worker" -- run -A workers.js
check "workers: args, seed, revoked blob URL" 0 "a,b seeded revoked blob workers started: 30" \
  -- run --seed=7 workers_inherit.js a b
unix_only check "exit with a pending FIFO read" 0 "exited 0" -- run -A fifo_exit.js
linux_only check "at most 32 blocking threads" 0 "ok"       -- run -A blocking_threads.js
unix_only check "heap limit from system memory" 0 "ok"       -- run -A heap_limit.js
unix_only check "symlinked entry keeps its path" 0 "/bin/tool.js true bin | /bin/tool.js true bin" -- run -A symlink_entry.js
check "command: output/status/spawn/stdio/kill" 0 "ok" -- run -A process.js
check "command: run permission denied" 0 "ok" -- run command_denied.js
check "ops: internal ops stay hidden after the fast-op upgrade" 0 "ok" -- run --no-prompt internal_ops_hidden.js
fd_target="$DE_RUNTIME_DIR/fd_target.txt"; echo content > "$fd_target"
check "fd ops: stat re-checks read (deny-read)" 0 "ok" -- run --allow-read --allow-write --deny-read="$fd_target" fd_permissions.js deny-read "$fd_target"
# The file is opened through a symlink; a deny rule naming either the symlink path
# or its target must still apply to later fd-based calls. Before check_opened_file
# the re-check used the canonical path only, so a rule naming the symlink was missed.
mkdir -p "$DE_RUNTIME_DIR/real" && echo content > "$DE_RUNTIME_DIR/real/secret.txt" && ln -s real "$DE_RUNTIME_DIR/link"
unix_only check "fd ops: stat re-checks the opened path (deny-read on the symlink)" 0 "ok" -- run --allow-read --allow-write --deny-read="$DE_RUNTIME_DIR/link/secret.txt" fd_permissions.js deny-read "$DE_RUNTIME_DIR/link/secret.txt"
# The rule must name the canonical target: the resolved path of the open file is canonical,
# while mktemp's directory can itself sit behind a symlink (/var -> /private/var on macOS).
fd_real_target="$(cd "$DE_RUNTIME_DIR/real" && pwd -P)/secret.txt"
unix_only check "fd ops: stat re-checks the resolved path (deny-read on the target)" 0 "ok" -- run --allow-read --allow-write --deny-read="$fd_real_target" fd_permissions.js deny-read "$DE_RUNTIME_DIR/link/secret.txt"
check "fd ops: utime re-checks write (deny-write)" 0 "ok" -- run --allow-read --allow-write --deny-write="$fd_target" fd_permissions.js deny-write "$fd_target"
check "fd ops: allowed without deny rules" 0 "ok" -- run --allow-read --allow-write fd_permissions.js allow "$fd_target"
# Deno.x.symbols.chmod/chown on a read-only FsFile; "denied" must run first, while the mode is still 644.
fd_mode_target="$DE_RUNTIME_DIR/fd_mode_target.txt"; echo content > "$fd_mode_target"; chmod 644 "$fd_mode_target"
unix_only check "fd ops: chmod/chown re-check write (deny-write)" 0 "ok" \
  -- run --allow-read --allow-write --deny-write="$fd_mode_target" fd_chmod_chown.js denied "$fd_mode_target"
unix_only check "fd ops: chmod/chown via Deno.x.symbols" 0 "ok" \
  -- run --allow-read --allow-write fd_chmod_chown.js allowed "$fd_mode_target"
check "Intl[Deno.x.symbols.v8BreakIterator]" 0 "ok" -- run v8_break_iterator.js
check "Deno.x.symbols.ref/unref: keys" 0 "ok" -- run worker_ref.js keys
check "Deno.x.symbols.ref: WorkerOptions ref false" 0 "ok" -- run worker_ref.js options
check "Deno.x.symbols.unref: Worker (twice)" 0 "ok" -- run worker_ref.js unref
check "Deno.x.symbols.ref: undoes unref" 0 "ok" -- run worker_ref.js ref
check "Deno.x.symbols.ref/unref: a state, not a counter" 0 "ok" -- run worker_ref.js state
check "Deno.x.symbols.unref: worker's own scope" 0 "ok" -- run --allow-read worker_ref.js self
check "Deno.x.serialize/deserialize" 0 "ok" -- run v8_serialize.js
check "Deno.x.crypto.CryptoHasher" 0 "ok" -- run crypto_hasher.js
# Native-API ports of upstream's node:-based permission specs (tests/specs/permission, skipped by the specs runner).
check "perm: kill(self, 0) needs no --allow-run" 0 "ok" -- run perm_kill_self.js
unix_only check "perm broker: signals carry their target" 0 "ok" -- run -A perm_broker.ts
unix_only check "perm broker: spawns carry argv, env and cwd" 0 "ok" -- run -A perm_broker_spawn.ts
unix_only check "perm: unix socket needs --allow-net (--deny-net)" 0 "ok" \
  -- run --allow-read --allow-write --deny-net unix_net_perm.js deny-net "$DE_RUNTIME_DIR"
unix_only check "perm: unix socket needs fs access (no permissions)" 0 "ok" \
  -- run --no-prompt unix_net_perm.js no-perms "$DE_RUNTIME_DIR"
linux_only check "perm: abstract unix socket needs only --allow-net" 0 "ok" \
  -- run --no-prompt --allow-net unix_net_perm.js abstract "$DE_RUNTIME_DIR"
check "perm: deny-net applies after name resolution" 0 "ok" \
  -- run --allow-net --deny-net=127.0.0.1,[::1] deny_net_bind.js
unix_only check "perm: deny-net applies to numeric address aliases" 0 "ok" \
  -- run --allow-net --deny-net=127.0.0.1,[::1] deny_net_bind.js numeric
check "perm: worker import permissions" 0 "ok" -- run -A --unstable-worker-options worker_import_perm.js
check "command: no ipc stdio" 0 "ok" -- run -A command_no_ipc.js
unix_only check "signals: listener delivery and removal" 0 "ok" -- run -A signals.js
check "import map as a file: URL" 0 "hello ts 42 2 from-import-map data-url <b>x</b>" \
  -- run --import-map="$HERE_URL/modules/import_map.json" modules/main.ts
check "remote import map is rejected" 1 "remote import maps are not supported" \
  -- run --import-map=https://example.com/map.json hello.js
check "short permission flags"   0 "undefined undefined" -- run -RW -N=localhost flags.js
check "deny flag"                0 "denied"       -- run -A --deny-net=example.com perm_deny.js
check "harness: expected failures" 0 "1 passed, 4 expected failures, 0 unexpected failures" \
  -- run -A ../harness/main.ts --quiet --expectations=../harness/fixtures/failing.expect.json ../harness/fixtures/failing.ts
check "harness: unexpected pass fails" 1 "UNEXPECTED PASS passes" \
  -- run -A ../harness/main.ts --quiet --expectations=../harness/fixtures/stale.expect.json ../harness/fixtures/failing.ts
STDIN='console.log("stdin", Deno.args.join())' check "run from stdin" 0 "stdin x,y" -- run - x y
check "version: Deno.version.deno" 0 "$VERSION"      -- eval -p "Deno.version.deno"
check "version: user agent"      0 "Deno/$VERSION"    -- eval -p "navigator.userAgent"
check "version: worker"          0 "Deno/$VERSION $VERSION" -- eval "new Worker('data:text/javascript,postMessage(navigator.userAgent+\" \"+Deno.version.deno)',{type:'module'}).onmessage=e=>{console.log(e.data);Deno.exit(0)}"
DERT=$(sed -n 's/^version = "\(.*\)"/\1/p' ../../cli/Cargo.toml | head -1)
check "version: Deno.version.deRuntime" 0 "$DERT" -- eval -p "Deno.version.deRuntime"
check "version: worker deRuntime" 0 "$DERT" -- eval "new Worker('data:text/javascript,postMessage(Deno.version.deRuntime)',{type:'module'}).onmessage=e=>{console.log(e.data);Deno.exit(0)}"
check "version: --version"       0 "implements deno $VERSION" -- --version
check "loader: text/redirect/content type" 0 "ok" -- run -A loader.ts
check "import permissions"       0 "ok"            -- run -A import_permissions.ts
check "module cache: records, refetch, redirects re-checked" 0 "ok" -- run -A module_cache.ts
check "loader security: importer, attributes, import map, defaults" 0 "ok" -- run -A loader_security.ts
check "loader: bytes import (raw imports)" 0 "true true" -- run -A --unstable-raw-imports bytes_import.ts
check "loader: decorators (TC39)" 0 "decorator class Greeter
hello" -- run decorators.ts
check "loader: auto-accessors" 0 "0" -- run accessor.ts
check "decorators: elements, accessors, metadata, replacement, order, errors" 0 "ok decorators" -- run decorators_full.ts
check "decorators: cycles, default export, .cts, .tsx, data:, blob:, workers" 0 "ok decorator modules" -- run -A decorators_modules.ts
check "decorators: stack trace of a throwing decorator" 1 "decorators_throw.ts:7:3" -- run decorators_throw.ts
check "decorators: eval" 0 "A" -- eval "let n; @((_: unknown, c: any) => { n = c.name }) class A {}; console.log(n)"
# Transpile behaviour corpus (tests/smoke/transpile): type stripping, enums, JSX, source maps. Output must not depend on the transpiler.
check "transpile: type annotations, overloads, declare, !:, satisfies" 0 "ok types" -- run transpile/types.ts
check "transpile: type-only imports/exports elided, side-effect imports kept" 0 "ok imports" -- run transpile/imports.ts
check "transpile: enums, namespaces, merging" 0 "ok enums" -- run transpile/enums.ts
check "transpile: constructor parameter properties and initialization order" 0 "default z | Base ctor | field a | field b | Derived body x=1 y=yy z=3 a=1" -- run transpile/param_props.ts
check "transpile: class fields use define semantics" 0 "[] true
ok class_fields" -- run transpile/class_fields.ts
check "transpile: classic JSX and fragments" 0 "ok jsx_classic" -- run transpile/jsx_classic.tsx
check "transpile: JSX @jsx/@jsxFrag pragmas" 0 "h(FRAGMENT,null,h(span,null,))" -- run transpile/jsx_pragma.tsx
check "transpile: JSX @jsxImportSource via import map" 0 "ok jsx_automatic" -- run --import-map transpile/import_map.json transpile/jsx_automatic.tsx
check "transpile: .mts and .cts modules" 0 "ok mts" -- run transpile/ext_mts.mts
check "transpile: dynamic import of TS modules" 0 "ok dyn" -- run transpile/dyn.ts
check "transpile: source map maps stack frames to original TS lines" 0 "at boom sourcemap.ts:12:9
    at sourcemap.ts:15:3" -- run transpile/sourcemap.ts
check "transpile: syntax error names the file and fails" 1 "syntax_error.ts" -- run transpile/syntax_error.ts
check "loader: .d.ts is an empty module" 0 "declaration imported" -- run import_dts.ts
check "log: info reaches stderr" 0 "Info Failed to resolve 'no-such-bin' for allow-run" -- run --allow-run=no-such-bin hello.js
check_absent "log: -q silences info" "Failed to resolve" -- run -q --allow-run=no-such-bin hello.js
check_absent "log: --log-level=error silences info" "Failed to resolve" -- run --log-level=error --allow-run=no-such-bin hello.js
check "log: -L debug"            0 "DEBUG RS - " -- run -L debug hello.js
check "log: invalid level"       1 "invalid log level" -- run -L loud hello.js
check "log: permission flag after the script" 0 "Permission flags have likely been incorrectly set" -- run hello.js --allow-net
check "unstable API without its flag" 70 "Unstable API 'Worker.deno.permissions'. The \`--unstable-worker-options\` flag must be provided." \
  -- run -A --enable-testing-features-do-not-use workers_unstable.js
check "worker: unsupported options warn" 0 "Warning: env, workerData option(s) are not supported for web Workers" -- run -A workers_options.js
check "remote modules: tls, --cert, gzip, https->http" 0 "ok" -- run -A remote_tls.ts
# GNU `timeout` is not on macOS by default (coreutils ships it as `gtimeout`);
# the pty runner stops itself after 30s, so without one of them just run it.
if command -v timeout >/dev/null 2>&1; then timeout_cmd=timeout
elif command -v gtimeout >/dev/null 2>&1; then timeout_cmd=gtimeout
else timeout_cmd=; fi
pty_run() {
  if [ -n "$timeout_cmd" ]; then "$timeout_cmd" 60 python3 pty_run.py "$@"
  else python3 pty_run.py "$@"; fi
}

# check_pty <name> <exit code> <output substring> <answers> -- <args...>: like check, on a terminal
# whose permission prompts get <answers> (see pty_run.py).
check_pty() {
  local name=$1 want_code=$2 want_out=$3 answers=$4; shift 5
  local out code
  if [ "$windows" = 1 ]; then echo "skip $name (needs a Unix pty)"; skipped=$((skipped + 1)); return; fi
  out=$(pty_run "$answers" "$BIN" "$@" 2>&1); code=$?
  if [ "$code" = "$want_code" ] && [[ "$out" == *"$want_out"* ]]; then
    echo "ok   $name"; pass=$((pass + 1))
  else
    echo "FAIL $name (exit $code, want $want_code; want output containing: $want_out)"
    echo "$out" | head -20 | sed 's/^/     | /'; fail=$((fail + 1))
  fi
}

check_pty "prompt: answers (y, n, y)" 0 "read=granted env=denied env=granted
read ok" yny -- run prompt.js
check_pty "prompt: allow all of a kind" 0 "read=granted env=granted env=granted" yA -- run prompt.js
check_pty "prompt: text" 0 'Deno requests read access to "/etc".' n -- run prompt.js
check_pty "prompt: an API call asks, y grants (and remembers)" 0 "read true
again true" y -- run prompt_access.js
check_pty "prompt: n denies the API call (and remembers)" 1 "read NotCapable" n -- run prompt_access.js
check_pty "prompt: --allow-read needs none" 0 "read true" "" -- run --allow-read prompt_access.js
DENO_TRACE_PERMISSIONS=1 check_pty "prompt: DENO_TRACE_PERMISSIONS=1 shows the stack" 0 \
  "└─ $HERE_URL/prompt_access.js:4:" y -- run prompt_access.js
check_absent_pty() {
  local name=$1 unwanted=$2; shift 3
  local out
  if [ "$windows" = 1 ]; then echo "skip $name (needs a Unix pty)"; skipped=$((skipped + 1)); return; fi
  out=$(pty_run yyy "$BIN" "$@" 2>&1)
  if [[ "$out" != *"$unwanted"* ]]; then
    echo "ok   $name"; pass=$((pass + 1))
  else
    echo "FAIL $name (output contains: $unwanted)"
    echo "$out" | head -20 | sed 's/^/     | /'; fail=$((fail + 1))
  fi
}
check_absent_pty "prompt: --no-prompt does not ask" "Allow?" -- run --no-prompt prompt.js
DENO_NO_PROMPT=1 check_absent_pty "prompt: DENO_NO_PROMPT=1 does not ask" "Allow?" -- run prompt.js
check "prompt: denied without a terminal" 0 "read=denied env=denied env=denied
read NotCapable" -- run prompt.js
check "unknown flag"             1 "unknown flag"  -- run --nope hello.js
check "missing file"             1 "error"         -- run does-not-exist.ts
check "flags: -- ends the flags" 0 "hi"            -- run -- hello.js
check "flags: bare --v8-flags keeps the script" 0 "hi" -- run --v8-flags hello.js
check "flags: -A takes no value" 1 '`-A` does not take a value' -- run -A=foo hello.js
check "flags: unknown V8 flag"   1 "V8 did not recognize flag" -- run --v8-flags=--nope hello.js
check "flags: --v8-flags=--help needs no script" 0 "--stack-size" -- run --v8-flags=--help
check_absent "flags: --v8-flags=--help runs nothing" "script ran" -- eval --v8-flags=--help "console.log('script ran')"
check "flags: -AR=<list> is R's list" 1 "error: --allow-all conflicts with --allow-read" -- run -AR=/tmp hello.js
check_absent "log: no warning when permissions came first" "Permission flags have likely" \
  -- run -R hello.js --allow-net
# --coverage writes V8 JSON for the script, also when it ends in Deno.exit().
for mode in "" exit; do
  cov="$DE_RUNTIME_DIR/cov-${mode:-end}"
  check "coverage: ${mode:-normal end}" 0 "" -- run --coverage="$cov" coverage.js $mode
  check "coverage: ${mode:-normal end} output" 0 "unused" -- eval -A \
    "for (const f of Deno.readDirSync('$cov')) if (f.isFile) console.log(Deno.readTextFileSync('$cov/' + f.name))"
done
# test: a report per script and per worker, so a module that several files import is reported once
# for each; every test file is covered (also one that calls Deno.exit()), the runner's own inline
# scripts are not reported.
test_cov="$DE_RUNTIME_DIR/cov-test"
check "coverage: test with several files" 1 "FAILED" \
  -- test --coverage="$test_cov" test_cmd/pass_test.ts test_cmd/fail_test.ts test_cmd/exit_test.ts
check "coverage: test reports each file and nothing else" 0 '["exit_test.ts","fail_test.ts","pass_test.ts"]' -- eval -A \
  "const urls = new Set(); for (const f of Deno.readDirSync('$test_cov')) if (f.isFile) { const u = JSON.parse(Deno.readTextFileSync('$test_cov/' + f.name)).url; if (u.startsWith('file:')) urls.add(u.split('/').pop()); } console.log(JSON.stringify([...urls].sort()))"
# DENO_COVERAGE_DIR is the environment variable (NODE_V8_COVERAGE is not read:
# Node tools set it for their child processes).
env_cov="$DE_RUNTIME_DIR/cov-env"
DENO_COVERAGE_DIR="$env_cov" check "coverage: DENO_COVERAGE_DIR" 0 "" -- run coverage.js
check "coverage: DENO_COVERAGE_DIR output" 0 "unused" -- eval -A \
  "for (const f of Deno.readDirSync('$env_cov')) if (f.isFile) console.log(Deno.readTextFileSync('$env_cov/' + f.name))"
# The runtime's own JS (`ext:` scripts) is in the V8 snapshot, where coverage cannot see it, so the
# normal binary leaves it out of the reports. The `no-snapshot` build (DE_RUNTIME_NO_SNAPSHOT=1, set
# by CI for it) reports it from the start of each runtime, and tools/js_coverage_report.js
# (needs bun) turns the reports into lcov for the .ts sources.
js_cov="$DE_RUNTIME_DIR/cov-runtime-js"
"$BIN" run --coverage="$js_cov" coverage.js >/dev/null 2>&1
ext_scripts='let n = 0; for (const f of Deno.readDirSync(Deno.args[0])) if (f.name.endsWith(".json") && JSON.parse(Deno.readTextFileSync(Deno.args[0] + "/" + f.name)).url.startsWith("ext:")) n++; console.log("ext scripts:", n > 0)'
if [ "${DE_RUNTIME_NO_SNAPSHOT:-}" = 1 ]; then
  check "coverage: runtime JS is reported without a snapshot" 0 "ext scripts: true" -- eval -A "$ext_scripts" "$js_cov"
  lcov="$js_cov/js.lcov"
  if bun ../../tools/js_coverage_report.js "$js_cov" "$lcov" >/dev/null 2>&1 \
    && grep -q '^SF:runtime/js/99_main.ts$' "$lcov" && grep -q '^SF:ext/webidl/00_webidl.ts$' "$lcov" \
    && grep -q '^DA:[0-9]*,[1-9]' "$lcov" && grep -q '^DA:[0-9]*,0$' "$lcov"; then
    echo "ok   coverage: runtime JS lcov maps back to the .ts files"; pass=$((pass + 1))
  else
    echo "FAIL coverage: runtime JS lcov maps back to the .ts files"; fail=$((fail + 1))
  fi
else
  check "coverage: runtime JS is not reported with a snapshot" 0 "ext scripts: false" -- eval -A "$ext_scripts" "$js_cov"
fi
# --inspect*: the Chrome DevTools Protocol (tests/unit/inspector_test.ts covers it in depth).
check "inspector: --inspect-brk, step, evaluate, resume" 0 "listed: true
paused in script: true
evaluated: 43
child: resumed 42
exit code: 0" -- run -A inspector.js
check "inspector: Network profiling" 0 "Network profiling passed" -- run -A inspector_network.js
check "inspector: --inspect announces the URL" 0 "Debugger listening on ws://127.0.0.1:" -- run --inspect=127.0.0.1:0 hello.js
check_absent "inspector: --inspect-publish-uid=http keeps it off stderr" "Debugger listening" \
  -- run --inspect=127.0.0.1:0 --inspect-publish-uid=http hello.js
check "inspector: bad port" 1 "Invalid inspector port '99999'" -- run --inspect=127.0.0.1:99999 hello.js

source ./wording_checks.sh

# Remote import: serve a TS module over HTTP with the runtime itself.
"$BIN" run -A modules/remote_server.ts >/dev/null 2>&1 & server_pid=$!
for _ in $(seq 50); do (exec 3<>/dev/tcp/127.0.0.1/18431) 2>/dev/null && break; sleep 0.1; done
check "remote import needs --allow-import" 1 "Requires import access to \"127.0.0.1:18431\"" -- run modules/remote_main.ts
check "remote import (+cache)"   0 "remote 7"      -- run --allow-import=127.0.0.1:18431 modules/remote_main.ts
check "cache dir: DE_RUNTIME_DIR, XDG_CACHE_HOME, HOME" 0 "true true true false" -- run -A cache_dir.js
check "flags: --allow-net=:PORT covers the local hosts" 0 "status 200" -- run -N=:18431 net_bare_port.ts
check "flags: --deny-net=:PORT wins over -A" 0 "error NotCapable" -- run -A --deny-net=:18431 net_bare_port.ts
kill "$server_pid" 2>/dev/null; server_pid=""; sleep 0.2
check "remote import from cache" 0 "remote 7"      -- run --allow-import=127.0.0.1:18431 modules/remote_main.ts

echo; echo "passed: $pass, failed: $fail, skipped: $skipped"
[ "$fail" = 0 ]
