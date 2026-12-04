#!/usr/bin/env python3
"""Post reproduced/inconclusive upstream triage results as tracker comments.

Default mode is a network-free dry run that writes Markdown previews. Use
--execute to post with an authenticated `gh` CLI. Exact reruns skip comments
already carrying the same content marker; changed results are never overwritten.

Example:
  python3 -I tools/post_repro_comments.py \
    --non-security-issue 10 --security-issue 11 \
    --preview-dir /tmp/de-runtime-repro-comments --execute
"""

import argparse
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys
import time


DEFAULT_REPORT = Path("/tmp/de-runtime-repro-20261203-c09b8580/report/results.json")
MAX_COMMENT = 60_000  # Leave headroom below GitHub's 65,536-character limit.
MARKER_RE = re.compile(
    r"<!-- de-runtime-repro-v1:([0-9a-f]{40}):(\d+):([0-9a-f]{64}):(\d+)/(\d+) -->"
)
VERDICTS = {"reproduced", "inconclusive"}


def neutralize_mentions(value):
    return str(value).replace("@", "@​")


def neutralize(value):
    """Keep untrusted prose from creating raw HTML or accidental @mentions."""
    return neutralize_mentions(value).replace("<", "&lt;").replace(">", "&gt;")


def inline(value):
    return "`" + neutralize_mentions(value).replace("`", "\\`") + "`"


def bullets(values):
    if not values:
        return "- None recorded.\n"
    return "".join(f"- {neutralize(value)}\n" for value in values)


def code_block(value, language="text"):
    value = neutralize_mentions(value)
    longest = max((len(run) for run in re.findall(r"`+", value)), default=0)
    fence = "`" * max(3, longest + 1)
    return f"{fence}{language}\n{value}\n{fence}\n"


def split_markdown(text, limit=MAX_COMMENT):
    """Split at line boundaries, closing/reopening fenced blocks at boundaries."""
    if len(text) <= limit:
        return [text]
    chunks = []
    current = ""
    fence_open = None
    fence_close = None

    def fence_transition(line, opening):
        stripped = line.strip()
        if opening:
            if fence_close.match(stripped):
                return None, None
            return opening, fence_close
        match = re.match(r"^(`{3,}|~{3,})(.*)$", stripped)
        if not match:
            return None, None
        token = match.group(1)
        return line.rstrip("\n"), re.compile(f"^{re.escape(token[0])}{{{len(token)},}}\\s*$")

    for line in text.splitlines(keepends=True):
        closing_size = len(fence_close and (fence_open + "\n") or "") if fence_open else 0
        if current and len(current) + len(line) + closing_size > limit:
            if fence_open:
                # Close with the same fence character/length as the opener.
                opener = fence_open.strip()
                token = re.match(r"^(`{3,}|~{3,})", opener).group(1)
                current += token + "\n"
            chunks.append(current)
            current = (fence_open + "\n") if fence_open else ""
        if len(current) + len(line) > limit:
            raise ValueError("A single Markdown line exceeds the comment chunk limit")
        current += line
        fence_open, fence_close = fence_transition(line, fence_open)
    if current:
        chunks.append(current)
    assert len("".join(chunk for chunk in chunks)) >= len(text)
    assert all(len(chunk) <= limit for chunk in chunks)
    return chunks


def render(row, triage):
    repro = row["reproduction"]
    parts = [
        f"## [#{row['number']}: {neutralize(row['title'])}]({row['url']})\n\n",
        f"**Verdict:** `{row['verdict']}`  \n"
        f"**Reproduction security flag:** `{str(row['security']).lower()}`  \n"
        f"**Reproduction batch:** `{row['batch']}`\n\n",
        "### Preliminary triage\n\n"
        f"- Category/subcategory: `{triage['category']}` / `{triage['subcategory']}`\n"
        f"- Confidence: `{triage['confidence']}`\n"
        f"- Original comments read: `{triage['comments_read']}`\n"
        f"- Rationale: {neutralize(triage['reason'])}\n"
        f"- Original fork paths:\n{bullets(triage['fork_paths'])}"
        f"- Original caveats:\n{bullets(triage['caveats'])}",
    ]
    if triage.get("security_rationale"):
        parts.append(f"- Original security rationale: {neutralize(triage['security_rationale'])}\n")
    parts.extend([
        f"\n### Summary\n\n{neutralize(row['summary'])}\n",
        f"\n### Expected behavior\n\n{neutralize(row['expected_behavior'])}\n",
        f"\n### Observed behavior\n\n{neutralize(row['observed_behavior'])}\n",
        "\n### Reproduction\n\n"
        f"- Source: `{repro['source']}` (original, adapted for this fork, or newly written)\n"
        f"- Case directory: {inline(repro['case_dir']) if repro['case_dir'] else 'None recorded'}\n"
        f"- Files:\n{bullets(repro['files'])}"
        f"- Permissions:\n{bullets(repro['permissions'])}"
        f"- Environment: {neutralize(repro['environment'])}\n",
        "\n### Commands and exit codes\n\n",
    ])
    if not repro["commands"]:
        parts.append("No runtime command was possible; see limitations.\n")
    for index, (command, exit_code) in enumerate(zip(repro["commands"], repro["exit_codes"]), 1):
        parts.append(f"#### Command {index} — exit code `{exit_code}`\n\n{code_block(command, 'sh')}\n")
    parts.extend([
        f"### Standard output excerpt\n\n{code_block(repro['stdout_excerpt'])}\n",
        f"### Standard error excerpt\n\n{code_block(repro['stderr_excerpt'])}\n",
        f"### Inspected fork paths\n\n{bullets(row['fork_paths'])}\n",
        f"### Limitations\n\n{bullets(row['limitations'])}\n",
        f"### Artifact paths\n\n{bullets(row['artifact_paths'])}\n",
    ])
    return "".join(parts)


def plan_comments(rows, triages, run_id):
    plans = []
    for row in rows:
        body = render(row, triages[row["number"]])
        digest = hashlib.sha256(body.encode()).hexdigest()
        # Reserve room for the idempotency marker and continuation heading.
        chunks = split_markdown(body, MAX_COMMENT - 300)
        total = len(chunks)
        for part, chunk in enumerate(chunks, 1):
            marker = f"<!-- de-runtime-repro-v1:{run_id}:{row['number']}:{digest}:{part}/{total} -->"
            continuation = f"\n**Comment part {part}/{total}.**\n" if total > 1 else ""
            full_body = marker + continuation + "\n" + chunk
            assert len(full_body) <= MAX_COMMENT
            plans.append({
                "number": row["number"], "part": part, "total": total,
                "digest": digest, "body": full_body,
                "security": row["triage_subcategory"] == "security",
                "verdict": row["verdict"],
            })
    return plans


def existing_markers(comments, run_id):
    found = {}
    for comment in comments:
        body = comment.get("body") or ""
        for match in MARKER_RE.finditer(body):
            marker_run, number, digest, part, total = match.groups()
            if marker_run == run_id:
                found.setdefault(int(number), {})[(int(part), int(total))] = digest
    return found


def gh_json(args, payload=None, attempts=5):
    command = ["gh", "api", *args]
    if payload is not None:
        command += ["--input", "-"]
    error = ""
    for attempt in range(attempts):
        try:
            result = subprocess.run(
                command, input=json.dumps(payload) if payload is not None else None,
                text=True, capture_output=True, timeout=180, check=False,
            )
            if result.returncode == 0:
                return json.loads(result.stdout)
            error = result.stderr.strip()
        except (subprocess.TimeoutExpired, json.JSONDecodeError) as exc:
            error = str(exc)
        if attempt + 1 < attempts:
            time.sleep(2 ** attempt)
    raise RuntimeError(f"gh api failed after {attempts} attempts: {error}")


def tracker_comments(repo, issue):
    pages = gh_json(["--paginate", "--slurp", f"repos/{repo}/issues/{issue}/comments?per_page=100"])
    return [comment for page in pages for comment in page]


def write_if_new_or_same(path, content):
    if path.exists():
        if path.read_text(encoding="utf-8") != content:
            raise RuntimeError(f"Refusing to overwrite different generated content: {path}")
        return
    with path.open("x", encoding="utf-8") as output:
        output.write(content)


def write_run_log(directory, log):
    content = json.dumps(log, indent=2) + "\n"
    path = directory / "posting-log.json"
    if path.exists() and path.read_text(encoding="utf-8") != content:
        stamp = log["finished_at"].replace(":", "").replace("-", "")
        path = directory / f"posting-log-{stamp}.json"
    write_if_new_or_same(path, content)
    return path


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--repo", default="ruihe774/de-runtime")
    parser.add_argument("--report", type=Path, default=DEFAULT_REPORT)
    parser.add_argument("--triage", type=Path, default=Path("/tmp/deno-bug-triage-work-20261203-c09b8580/report/triage.json"))
    parser.add_argument("--non-security-issue", type=int, required=True)
    parser.add_argument("--security-issue", type=int, required=True)
    parser.add_argument("--preview-dir", type=Path, required=True)
    parser.add_argument("--execute", action="store_true", help="actually POST comments; default is dry-run")
    parser.add_argument("--delay", type=float, default=1.0, help="seconds between posts (default: 1)")
    args = parser.parse_args(argv)
    if args.delay < 0:
        parser.error("--delay must be nonnegative")
    rows = json.loads(args.report.read_text(encoding="utf-8"))
    triages = {row["number"]: row for row in json.loads(args.triage.read_text(encoding="utf-8"))}
    selected = [row for row in rows if row["verdict"] in VERDICTS]
    assert len({row["number"] for row in selected}) == len(selected)
    summary = json.loads((args.report.parent / "summary.json").read_text(encoding="utf-8"))
    run_id = summary["fork_commit"]
    assert re.fullmatch(r"[0-9a-f]{40}", run_id)
    plans = plan_comments(selected, triages, run_id)
    groups = {
        False: (args.non_security_issue, "non-security"),
        True: (args.security_issue, "security"),
    }
    for security, (tracker, name) in groups.items():
        directory = args.preview_dir / name
        directory.mkdir(parents=True, exist_ok=True)
        for plan in (p for p in plans if p["security"] == security):
            path = directory / f"{plan['number']}-{plan['part']:02d}-of-{plan['total']:02d}.md"
            write_if_new_or_same(path, plan["body"])
    print(json.dumps({
        "mode": "execute" if args.execute else "dry-run",
        "comments": len(plans),
        "non_security": sum(not p["security"] for p in plans),
        "security": sum(p["security"] for p in plans),
        "reproduced": sum(p["verdict"] == "reproduced" for p in plans),
        "inconclusive": sum(p["verdict"] == "inconclusive" for p in plans),
        "preview_dir": str(args.preview_dir),
    }, indent=2))
    if not args.execute:
        print("Dry run only; no network calls made. Re-run with --execute to post.")
        return

    log = {"started_at": datetime.now(timezone.utc).isoformat(), "repo": args.repo,
           "run_id": run_id, "posted": [], "skipped": []}
    for security, (tracker, name) in groups.items():
        planned = [p for p in plans if p["security"] == security]
        existing = existing_markers(tracker_comments(args.repo, tracker), run_id)
        for number in {p["number"] for p in planned}:
            expected = {(p["part"], p["total"]): p["digest"] for p in planned if p["number"] == number}
            actual = existing.get(number, {})
            if actual and any(actual.get(key) != value for key, value in expected.items() if key in actual):
                raise RuntimeError(f"Tracker #{tracker} has a different version of upstream #{number}; refusing duplicates")
            if any(key not in expected for key in actual):
                raise RuntimeError(f"Tracker #{tracker} has unexpected parts for upstream #{number}; refusing duplicates")
        for plan in planned:
            key = (plan["part"], plan["total"])
            if existing.get(plan["number"], {}).get(key) == plan["digest"]:
                log["skipped"].append({"tracker": tracker, "number": plan["number"], "part": plan["part"]})
                print(f"Skipping existing {name} comment for #{plan['number']} part {plan['part']}/{plan['total']}")
                continue
            response = gh_json(["--method", "POST", f"repos/{args.repo}/issues/{tracker}/comments"], {"body": plan["body"]})
            log["posted"].append({"tracker": tracker, "number": plan["number"], "part": plan["part"],
                                  "comment_id": response["id"], "url": response["html_url"]})
            print(f"Posted {name} #{plan['number']} part {plan['part']}/{plan['total']}: {response['html_url']}", flush=True)
            if args.delay:
                time.sleep(args.delay)
    log["finished_at"] = datetime.now(timezone.utc).isoformat()
    log_path = write_run_log(args.preview_dir, log)
    print(json.dumps({"posted": len(log["posted"]), "skipped": len(log["skipped"]),
                      "log": str(log_path)}, indent=2))


if __name__ == "__main__":
    try:
        main()
    except (OSError, RuntimeError, AssertionError, ValueError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        sys.exit(1)
