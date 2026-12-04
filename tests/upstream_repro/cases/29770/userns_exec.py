#!/usr/bin/env python3
# Trusted helper for the #29770 case: run a command as uid 0 inside a new
# unprivileged user namespace (a root-like context for capability checks, the
# same situation as the issue's Docker container). No host state is changed.
# Usage: python3 -I userns_exec.py <program> [args...]
import os
import sys

CLONE_NEWUSER = 0x10000000

outer_uid = os.getuid()
os.unshare(CLONE_NEWUSER)
# Map namespace uid 0 to the invoking user. Leave the gid map unmapped so that
# /proc/self/setgroups stays "allow" (writing an unprivileged gid_map would
# require setting it to "deny", which disables setgroups()).
with open("/proc/self/uid_map", "w", encoding="ascii") as f:
    f.write(f"0 {outer_uid} 1\n")
os.execv(sys.argv[1], sys.argv[1:])
