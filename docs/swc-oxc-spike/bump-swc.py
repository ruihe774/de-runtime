#!/usr/bin/env python3
"""Spike A of docs/swc-oxc-spike.md: bump vendored deno_ast to latest swc.

Copies vendor/deno_ast to a scratch dir (default: a temp dir), rewrites the
swc_* / dprint-swc-ext versions in its Cargo.toml to the versions below
(the latest crates.io releases as of 2026-12-01), and runs
`cargo check --features transpiling`. The copied crate is a generated
artifact and is never committed; this script is the persistent part.

Usage:
    docs/swc-oxc-spike/bump-swc.py [--aligned] [--out DIR] [--no-check]

--aligned pins the crates dprint-swc-ext also depends on to dprint's
generation (parser 47 / ast 30 / common 27 / atoms 10 / lexer 46) instead
of the absolute latest, reproducing the 57-error variant (vs 85 naive).
"""
import argparse
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]

LATEST = {
    "swc_atoms": "11",
    "swc_common": "28",
    "swc_config": "7",
    "swc_config_macro": "2",
    "swc_ecma_ast": "31",
    "swc_ecma_codegen": "34",
    "swc_ecma_codegen_macros": "3",
    "swc_ecma_lexer": "47",
    "swc_ecma_loader": "29",
    "swc_ecma_parser": "48",
    "swc_ecma_transforms_base": "52",
    "swc_ecma_transforms_classes": "52",
    "swc_ecma_transforms_proposal": "52",
    "swc_ecma_transforms_react": "58",
    "swc_ecma_transforms_typescript": "58",
    "swc_ecma_utils": "37",
    "swc_ecma_visit": "31",
    "swc_eq_ignore_macros": "2",
    "swc_macros_common": "1",
    "swc_sourcemap": "10",
    "swc_visit": "3",
    "swc_ecma_transforms_macros": "2",
    "dprint-swc-ext": "0.28",
}

# dprint-swc-ext 0.28.1's pins for the crates it shares with deno_ast.
ALIGNED = {
    "swc_atoms": "10",
    "swc_common": "27",
    "swc_ecma_ast": "30",
    "swc_ecma_lexer": "46",
    "swc_ecma_parser": "47",
}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--aligned", action="store_true")
    ap.add_argument("--out", type=Path)
    ap.add_argument("--no-check", action="store_true")
    args = ap.parse_args()

    out = args.out or Path(tempfile.mkdtemp(prefix="deno_ast_latest-"))
    if out.exists() and any(out.iterdir()):
        sys.exit(f"{out} already exists and is not empty")
    shutil.copytree(REPO / "vendor/deno_ast", out, dirs_exist_ok=True)
    # A copied Cargo.lock would pin the old generation; let cargo resolve.
    (out / "Cargo.lock").unlink(missing_ok=True)

    versions = dict(LATEST)
    if args.aligned:
        versions.update(ALIGNED)
    manifest = out / "Cargo.toml"
    text = manifest.read_text()
    for name, ver in versions.items():
        text, n = re.subn(
            rf'(\[dependencies\.{re.escape(name)}\]\nversion = )"[^"]+"',
            rf'\g<1>"{ver}"',
            text,
        )
        if n == 0:
            print(f"warning: no version rewritten for {name}", file=sys.stderr)
    manifest.write_text(text)
    print(f"spike crate: {out} ({'aligned' if args.aligned else 'naive'} latest)")

    if args.no_check:
        return 0
    proc = subprocess.run(
        ["cargo", "check", "--features", "transpiling"], cwd=out
    )
    return proc.returncode


if __name__ == "__main__":
    sys.exit(main())
