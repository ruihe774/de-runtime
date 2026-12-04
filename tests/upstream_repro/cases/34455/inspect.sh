#!/usr/bin/env bash
# Static inspection for issue 34455: the unconditional Send impl and the Drop
# that runs T's destructors on whichever thread drops the arena.
set -u
ROOT=/mnt/workspace/de-runtime
FILE="$ROOT/libs/core/arena/shared_atomic_arena.rs"
echo "== unconditional Send impl =="
grep -n "unsafe impl<T> Send for ArenaSharedAtomic<T>" "$FILE"
echo "== static assertions =="
grep -n "assert_impl_any!(ArenaSharedAtomic<()>: Send)\|assert_not_impl_any!(ArenaSharedAtomic<()>: Sync)" "$FILE"
echo "== Drop impl =="
sed -n '/^impl<T> Drop for ArenaSharedAtomic<T> {/,/^}/p' "$FILE"
echo "== non-test users of ArenaSharedAtomic in the tree =="
grep -rn "ArenaSharedAtomic" "$ROOT/libs" "$ROOT/runtime" "$ROOT/ext" "$ROOT/cli" --include=*.rs \
  | grep -v "libs/core/arena/shared_atomic_arena.rs" || echo "(none)"
echo "== public export =="
grep -n "pub mod arena" "$ROOT/libs/core/lib.rs"
grep -n "pub use shared_atomic_arena" "$ROOT/libs/core/arena/mod.rs"
