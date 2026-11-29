#!/bin/sh
# RUSTC_WORKSPACE_WRAPPER for instrumented builds: cargo runs it for workspace members
# only (this repo's crates, including the path deps under ext/, libs/, runtime/), so
# `-C instrument-coverage` is not applied to registry crates. Instrumenting those is
# slow (RSA key generation in num-bigint-dig gets 10-25x slower) and useless for the report.
# Build scripts and proc-macros are left alone: running an instrumented build script
# drops stray default_*.profraw files, and a proc-macro would need the profiler runtime.
#
# The instrumented crates also get v0 symbol mangling, which llvm-cov needs for readable
# names. It is set here rather than through RUSTFLAGS because RUSTFLAGS replaces the
# rustflags of .cargo/config.toml (`--cfg tokio_unstable`, ...) instead of adding to them.
#
#   RUSTC_WORKSPACE_WRAPPER=$PWD/tests/coverage/rustc-wrapper.sh cargo build -p de-runtime
rustc=$1
shift
case " $* " in
  *" --crate-name build_script_"* | *" --crate-type proc-macro "*) exec "$rustc" "$@" ;;
esac
exec "$rustc" -C instrument-coverage -C symbol-mangling-version=v0 "$@"
