#!/usr/bin/env python3
"""Check the extension-list invariants that the compiler does not enforce.

The compiler enforces that every construction site fills every field of
`RuntimeExtensions`. It does not enforce the *order* of the lazy-init args
list in `worker.rs`, nor that `shared.rs`'s deps precede their dependent in
`into_vec`. This script checks those, plus struct/into_vec/site set equality.

Usage: python3 review/smell/check_extensions.py
Exit code 0 = all checks pass.
"""

import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]

CRATE_FIELD = {
    "deno_telemetry": "telemetry",
    "deno_webidl": "webidl",
    "deno_web": "web",
    "deno_fetch": "fetch",
    "deno_websocket": "websocket",
    "deno_crypto": "crypto",
    "deno_net": "net",
    "deno_tls": "tls",
    "deno_http": "http",
    "deno_io": "io",
    "deno_fs": "fs",
    "deno_os": "os",
    "deno_process": "process",
}
OPS_FIELD = {
    "ops::runtime": "runtime_ops",
    "ops::worker_host": "worker_host",
    "ops::fs_events": "fs_events",
    "ops::permissions": "permissions",
    "ops::tty": "tty",
    "ops::http": "http_runtime",
    "ops::bootstrap": "bootstrap",
    "ops::web_worker": "web_worker",
}

failures = []


def read(rel):
    return (ROOT / rel).read_text()


def match_pair(text, idx, opening, closing):
    """Return the body between the pair starting at text[idx] == opening."""
    assert text[idx] == opening, (text[idx], opening)
    depth = 0
    for i in range(idx, len(text)):
        if text[i] == opening:
            depth += 1
        elif text[i] == closing:
            depth -= 1
            if depth == 0:
                return text[idx + 1 : i]
    raise ValueError(f"unbalanced {opening}{closing}")


def struct_fields(ext):
    m = re.search(r"pub struct RuntimeExtensions\s*\{", ext)
    body = match_pair(ext, m.end() - 1, "{", "}")
    return re.findall(r"^\s*pub\s+(\w+)\s*:\s*Extension", body, re.M)


def into_vec_order(ext):
    m = re.search(r"pub fn into_vec.*?vec!\s*\[", ext, re.S)
    body = match_pair(ext, m.end() - 1, "[", "]")
    return [e.strip().rstrip(",") for e in body.split(",") if e.strip()]


def top_level_entries(body):
    """Return (field, RHS) for fields at the body's own brace depth.

    Nested structs (e.g. `deno_fetch::Options { user_agent: ... }`) must not
    be mistaken for fields of `RuntimeExtensions`.
    """
    entries = []
    current = None
    buf = []
    depth = 0
    for line in body.splitlines():
        if depth == 0:
            m = re.match(r"\s*(\w+)\s*:\s*(.*)", line)
            if m:
                if current is not None:
                    entries.append((current, "\n".join(buf)))
                current, buf = m.group(1), [m.group(2)]
            elif current is not None:
                buf.append(line)
        elif current is not None:
            buf.append(line)
        for ch in line:
            if ch in "{([":
                depth += 1
            elif ch in "})]":
                depth -= 1
    if current is not None:
        entries.append((current, "\n".join(buf)))
    return entries


def construction_site(rel, anchor=None):
    text = read(rel)
    start = text.index(anchor) if anchor else 0
    m = re.search(r"RuntimeExtensions\s*\{", text[start:])
    open_idx = start + m.end() - 1
    body = match_pair(text, open_idx, "{", "}")
    return [field for field, _ in top_level_entries(body)]


def field_exprs(body):
    """Map field -> RHS text (top-level fields only)."""
    return dict(top_level_entries(body))


def check(label, ok, detail=""):
    print(f"{'PASS' if ok else 'FAIL'}  {label}" + (f"  ({detail})" if detail else ""))
    if not ok:
        failures.append(label)


ext = read("runtime/extension_list.rs")
fields = struct_fields(ext)
order = into_vec_order(ext)
check("struct fields are unique", len(fields) == len(set(fields)))
check(
    "into_vec covers struct exactly",
    set(order) == set(fields) and len(order) == len(fields),
    f"struct={len(fields)} vec={len(order)} missing={sorted(set(fields)-set(order))} extra={sorted(set(order)-set(fields))}",
)

sites = {
    "snapshot.rs": construction_site("runtime/snapshot.rs"),
    "snapshot_info.rs": construction_site("runtime/snapshot_info.rs"),
    "worker.rs": construction_site("runtime/worker.rs", "fn common_extensions"),
    "web_worker.rs": construction_site("runtime/web_worker.rs"),
}
for name, site in sites.items():
    check(
        f"{name} fills struct exactly",
        set(site) == set(fields),
        f"missing={sorted(set(fields)-set(site))} extra={sorted(set(site)-set(fields))}",
    )

# Lazy-init fields of common_extensions, in source order.
worker = read("runtime/worker.rs")
common_start = worker.index("fn common_extensions")
m = re.search(r"RuntimeExtensions\s*\{", worker[common_start:])
open_idx = common_start + m.end() - 1
common_body = match_pair(worker, open_idx, "{", "}")
lazy_fields = [
    f for f, expr in field_exprs(common_body).items() if "lazy_init" in expr
]

args_m = re.search(r"\.lazy_init_extensions\(vec!\s*\[", worker)
args_body = match_pair(worker, args_m.end() - 1, "[", "]")
args_crates = re.findall(
    r"(deno_\w+::deno_\w+|ops::\w+::deno_\w+)::args", args_body
)
args_fields = []
for crate in args_crates:
    if crate.startswith("ops::"):
        args_fields.append(OPS_FIELD[crate.split("::")[0] + "::" + crate.split("::")[1]])
    else:
        args_fields.append(CRATE_FIELD[crate.split("::")[0]])

check(
    "lazy_init fields match lazy_init_extensions order",
    lazy_fields == args_fields,
    f"lazy={lazy_fields} args={args_fields}",
)

# shared.rs deps must exist and precede `runtime` in into_vec.
shared = read("runtime/shared.rs")
deps_body = match_pair(
    shared, re.search(r"deps\s*=\s*\[", shared).end() - 1, "[", "]"
)
deps = re.findall(r"\b(deno_\w+)\b", deps_body)
dep_fields = [CRATE_FIELD[d] for d in deps]
runtime_idx = order.index("runtime")
check(
    "shared.rs deps exist in into_vec",
    all(f in order for f in dep_fields),
    f"missing={[f for f in dep_fields if f not in order]}",
)
check(
    "shared.rs deps precede runtime",
    all(order.index(f) < runtime_idx for f in dep_fields if f in order),
    f"deps={dep_fields} runtime_idx={runtime_idx}",
)

sys.exit(1 if failures else 0)
