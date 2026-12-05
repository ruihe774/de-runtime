#!/usr/bin/env python3
"""List external (crates.io) dependencies, direct or transitive, whose locked
version was released more than a given age ago (default: 1 year).

Usage: tools/old-deps.py [--days N] [--cache FILE] [--kinds normal,build,dev] [--all]

Reads `cargo metadata --locked` (every workspace member, all target platforms) and
follows only normal (runtime) dependencies by default: dev-dependencies and
build-dependencies, and packages reachable only through them, are left out
(--kinds normal,build,dev to include them). --kinds filters the edges leaving
workspace members only for dev; normal edges are always followed below a
package that is reached, and build edges are too when "build" is given, so
--kinds build lists the crates the build scripts need (cc, cmake, ...) and their
normal dependencies. Packages without a `source`
(workspace members and the `vendor/` path patches) are inside this repo and are
skipped. The kind column says who depends on a package:
  workspace         only workspace members (directly)
  vendor            only crates under vendor/
  workspace+vendor  both, and no external package
  transitive        at least one other external package depends on it too (even
                    if a workspace member or vendor crate also does), so
                    replacing it needs the other dependents to move as well

Release dates (`pubtime`) are read from cargo's local sparse-index cache
(~/.cargo/registry/index/index.crates.io-*/.cache), which works offline. For
versions missing there, the crates.io API is queried (`created_at`), one
request per crate at <= 1 req/s as crates.io requires, and the answers are
kept in a JSON file (default: target/old-deps-cache.json). Python 3 stdlib only.
"""
import argparse, glob, json, os, subprocess, sys, time, urllib.request, urllib.error
from datetime import datetime, timedelta, timezone

UA = "de-runtime-old-deps-script (https://github.com/denoland/deno fork)"


def index_cache_path(base, name):
    n = name.lower()
    if len(n) <= 2:
        rel = os.path.join(str(len(n)), n)
    elif len(n) == 3:
        rel = os.path.join("3", n[0], n)
    else:
        rel = os.path.join(n[:2], n[2:4], n)
    return os.path.join(base, rel)


def local_dates(name):
    """{version: pubtime} from cargo's cached crates.io index entry, if any."""
    cargo_home = os.environ.get("CARGO_HOME", os.path.expanduser("~/.cargo"))
    for base in glob.glob(os.path.join(cargo_home, "registry", "index", "index.crates.io-*", ".cache")):
        try:
            with open(index_cache_path(base, name), "rb") as f:
                data = f.read()
        except OSError:
            continue
        out = {}
        for part in data.split(b"\0"):
            if part.startswith(b"{"):
                try:
                    e = json.loads(part)
                except ValueError:
                    continue
                if e.get("pubtime"):
                    out[e["vers"]] = e["pubtime"]
        return out
    return {}


def fetch_date(name, version):
    url = f"https://crates.io/api/v1/crates/{name}/{version}"
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    for attempt in range(5):
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.load(r)["version"]["created_at"]
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            if e.code == 429 or e.code >= 500:
                time.sleep(5 * (attempt + 1))
                continue
            raise
        except urllib.error.URLError:
            time.sleep(5 * (attempt + 1))
    raise RuntimeError(f"failed to fetch {name} {version}")


def load_graph(root, kinds):
    """External packages reachable from the workspace members through edges of
    the given kinds, with the set of who depends on each.

    Returns ({(name, version): source}, {(name, version): {"workspace"|"vendor"|"external"}}).
    `cargo metadata` lists every target-specific dependency (no platform filter)."""
    out = subprocess.run(
        ["cargo", "metadata", "--format-version", "1", "--locked"],
        cwd=root, check=True, capture_output=True, text=True,
    ).stdout
    meta = json.loads(out)
    pkgs = {p["id"]: p for p in meta["packages"]}
    nodes = {n["id"]: n for n in meta["resolve"]["nodes"]}
    vendor_dir = os.path.join(root, "vendor") + os.sep

    def who_is(p):
        if p["source"]:
            return "external"
        return "vendor" if p["manifest_path"].startswith(vendor_dir) else "workspace"

    def wanted(dep, kinds):
        # dep_kinds: [{"kind": null | "dev" | "build", "target": ...}]; null is a normal dependency
        return any((k["kind"] or "normal") in kinds for k in dep["dep_kinds"])

    # Dev-dependencies exist only for workspace members (only their tests build
    # them), so `kinds` filters the members' own edges alone. Every package in the
    # graph runs its build script, so build edges are followed at every level when
    # "build" is requested; what a package needs to compile is a normal dependency
    # of it. A member reached through an edge (a build-dependency on another
    # member) is visited a second time, as a dependency rather than a root.
    below = {"normal"} | ({"build"} & kinds)
    visited = {(m, True) for m in meta["workspace_members"]}
    stack = list(visited)
    dependents = {}
    while stack:
        pid, is_root = stack.pop()
        who = who_is(pkgs[pid])
        for dep in nodes[pid]["deps"]:
            if not wanted(dep, kinds if is_root else below):
                continue
            d = pkgs[dep["pkg"]]
            if d["source"]:
                dependents.setdefault((d["name"], d["version"]), set()).add(who)
            if (dep["pkg"], False) not in visited:
                visited.add((dep["pkg"], False))
                stack.append((dep["pkg"], False))
    seen = {p for p, _ in visited}
    ext = {(pkgs[i]["name"], pkgs[i]["version"]): pkgs[i]["source"] for i in seen if pkgs[i]["source"]}
    return ext, dependents


def kind_of(who):
    if not who:
        return "unused"  # in the lockfile but no one depends on it (e.g. patched out)
    if "external" in who:
        return "transitive"
    return "+".join(k for k in ("workspace", "vendor") if k in who)


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--days", type=int, default=365, help="minimum age in days")
    ap.add_argument("--kinds", default="normal", help="comma-separated dependency kinds to follow: normal, build, dev")
    ap.add_argument("--cache", default=None)
    ap.add_argument("--all", action="store_true", help="list every dependency, not only old ones")
    a = ap.parse_args()

    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    cache_path = a.cache or os.path.join(root, "target", "old-deps-cache.json")

    ext, dependents = load_graph(root, set(a.kinds.split(",")))

    cache = {}
    if os.path.exists(cache_path):
        with open(cache_path) as f:
            cache = json.load(f)

    todo = [k for k, s in ext.items() if s.startswith("registry+") and f"{k[0]} {k[1]}" not in cache]
    local = {}
    for n, v in sorted(todo):
        if n not in local:
            local[n] = local_dates(n)
        if v in local[n]:
            cache[f"{n} {v}"] = local[n][v]
    todo = [k for k in todo if f"{k[0]} {k[1]}" not in cache]
    for i, (n, v) in enumerate(sorted(todo), 1):
        print(f"[{i}/{len(todo)}] {n} {v}", file=sys.stderr)
        try:
            cache[f"{n} {v}"] = fetch_date(n, v)
        except RuntimeError as e:  # e.g. offline: report as unknown, don't cache
            print(e, file=sys.stderr)
            continue
        os.makedirs(os.path.dirname(cache_path), exist_ok=True)
        with open(cache_path, "w") as f:
            json.dump(cache, f, indent=1, sort_keys=True)
        time.sleep(1)

    cutoff = datetime.now(timezone.utc) - timedelta(days=a.days)
    rows = []
    for (n, v), src in ext.items():
        kind = kind_of(dependents.get((n, v)))
        d = cache.get(f"{n} {v}")
        if d is None:
            rows.append((None, n, v, kind, src))
            continue
        dt = datetime.fromisoformat(d.replace("Z", "+00:00"))
        if a.all or dt < cutoff:
            rows.append((dt, n, v, kind, src))
    rows.sort(key=lambda r: (r[0] is not None, r[0] or datetime.min.replace(tzinfo=timezone.utc), r[1]))

    print(f"{'crate':40} {'version':18} {'released':11} {'age(y)':>6}  kind")
    now = datetime.now(timezone.utc)
    for dt, n, v, kind, src in rows:
        if dt is None:
            print(f"{n:40} {v:18} {'unknown':11} {'':>6}  {kind} ({src})")
        else:
            print(f"{n:40} {v:18} {dt:%Y-%m-%d} {(now - dt).days / 365.25:6.1f}  {kind}")
    counts = {}
    for r in rows:
        counts[r[3]] = counts.get(r[3], 0) + 1
    summary = ", ".join(f"{c} {k}" for k, c in sorted(counts.items()))
    print(f"\n{len(rows)} of {len(ext)} external packages "
          f"{'listed' if a.all else f'released over {a.days} days ago'}; {summary}", file=sys.stderr)


if __name__ == "__main__":
    main()
