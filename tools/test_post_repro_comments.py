#!/usr/bin/env python3
"""Offline tests: python3 -I tools/test_post_repro_comments.py."""

import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch


spec = importlib.util.spec_from_file_location(
    "post_repro_comments", Path(__file__).with_name("post_repro_comments.py")
)
poster = importlib.util.module_from_spec(spec)
spec.loader.exec_module(poster)
RUN_ID = "a" * 40


def row(number=123, security=False):
    return {
        "number": number,
        "url": f"https://github.com/denoland/deno/issues/{number}",
        "title": "Synthetic <example>",
        "verdict": "reproduced",
        "summary": "Observed @std behavior.",
        "expected_behavior": "Expected result.",
        "observed_behavior": "Actual result.",
        "reproduction": {
            "source": "adapted", "case_dir": "cases/123", "files": ["cases/123/repro.js"],
            "commands": ["timeout 15s de-runtime run repro.js"], "exit_codes": [1],
            "stdout_excerpt": "out", "stderr_excerpt": "err",
            "permissions": ["--allow-read"], "environment": "Linux, loopback only",
        },
        "fork_paths": ["ext/web"], "security": security,
        "limitations": ["Synthetic fixture."], "artifact_paths": ["artifacts/123/run.log"],
        "batch": 1, "triage_subcategory": "security" if security else "non_security",
        "triage_confidence": "low",
    }


def triage(number=123, security=False):
    return {
        "number": number, "category": "probably_relevant",
        "subcategory": "security" if security else "non_security",
        "confidence": "low", "reason": "Preliminary reason.",
        "fork_paths": ["ext/web"], "caveats": ["No initial repro."],
        "security_rationale": "Candidate only." if security else None,
        "comments_read": 4,
    }


class Tests(unittest.TestCase):
    def test_render_contains_every_structured_field(self):
        rendered = poster.render(row(), triage())
        for value in (
            "123", "Synthetic", "reproduced", "Preliminary reason", "Original comments read",
            "Expected result", "Actual result", "adapted", "cases/123/repro.js",
            "timeout 15s", "exit code `1`", "Standard output", "Standard error", "--allow-read",
            "Linux, loopback only", "ext/web", "Synthetic fixture", "artifacts/123/run.log",
        ):
            self.assertIn(value, rendered)
        self.assertIn("&lt;example&gt;", rendered)
        self.assertNotIn("@std", rendered)

    def test_code_blocks_preserve_literal_output(self):
        rendered = poster.code_block("if (a < b) -> @std <tag>")
        self.assertIn("a < b", rendered)
        self.assertIn("->", rendered)
        self.assertIn("<tag>", rendered)
        self.assertNotIn("@std", rendered)

    def test_security_rationale_included(self):
        rendered = poster.render(row(security=True), triage(security=True))
        self.assertIn("Original security rationale: Candidate only.", rendered)
        self.assertIn("`security`", rendered)

    def test_plan_markers_and_tracker_split(self):
        plans = poster.plan_comments([row(), row(456, True)], {123: triage(), 456: triage(456, True)}, RUN_ID)
        self.assertEqual(len(plans), 2)
        self.assertEqual({p["security"] for p in plans}, {False, True})
        for plan in plans:
            match = poster.MARKER_RE.search(plan["body"])
            self.assertIsNotNone(match)
            self.assertEqual(match.group(1), RUN_ID)
            self.assertLessEqual(len(plan["body"]), poster.MAX_COMMENT)

    def test_existing_markers_skip_only_same_run(self):
        body = poster.plan_comments([row()], {123: triage()}, RUN_ID)[0]["body"]
        found = poster.existing_markers([{"body": body}], RUN_ID)
        self.assertEqual(found[123][(1, 1)], poster.plan_comments([row()], {123: triage()}, RUN_ID)[0]["digest"])
        self.assertEqual(poster.existing_markers([{"body": body}], "b" * 40), {})

    def test_split_preserves_lines_and_closes_fences(self):
        text = "### Example\n\nbefore\n\n```text\n" + "".join(f"line {i:02d} payload\n" for i in range(20)) + "```\nafter\n"
        chunks = poster.split_markdown(text, 90)
        self.assertGreater(len(chunks), 1)
        self.assertTrue(all(len(chunk) <= 90 for chunk in chunks))
        combined = "".join(chunks)
        for i in range(20):
            self.assertIn(f"line {i:02d} payload\n", combined)
        self.assertIn("before\n", combined)
        self.assertIn("after\n", combined)
        self.assertEqual(combined.count("```text"), combined.count("```\n"))

    def test_short_markdown_not_split(self):
        self.assertEqual(poster.split_markdown("hello\n", 90), ["hello\n"])

    def test_write_refuses_changed_content(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "preview.md"
            poster.write_if_new_or_same(path, "same")
            poster.write_if_new_or_same(path, "same")
            with self.assertRaises(RuntimeError):
                poster.write_if_new_or_same(path, "different")
            self.assertEqual(path.read_text(), "same")

    def test_gh_post_uses_stdin_payload(self):
        completed = type("Result", (), {"returncode": 0, "stdout": '{"id": 1}', "stderr": ""})()
        with patch.object(poster.subprocess, "run", return_value=completed) as run:
            response = poster.gh_json(["--method", "POST", "repos/a/b/issues/1/comments"], {"body": "hello"})
        self.assertEqual(response, {"id": 1})
        self.assertEqual(json.loads(run.call_args.kwargs["input"]), {"body": "hello"})
        self.assertIn("--input", run.call_args.args[0])

    def test_rerun_log_does_not_overwrite_or_fail(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            first = {"finished_at": "2026-12-04T00:00:00+00:00", "posted": [1]}
            second = {"finished_at": "2026-12-04T00:01:00+00:00", "posted": [], "skipped": [1]}
            first_path = poster.write_run_log(root, first)
            second_path = poster.write_run_log(root, second)
            self.assertNotEqual(first_path, second_path)
            self.assertEqual(json.loads(first_path.read_text())["posted"], [1])
            self.assertEqual(json.loads(second_path.read_text())["skipped"], [1])

    def test_main_defaults_to_offline_dry_run(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            result = row()
            (root / "results.json").write_text(json.dumps([result]))
            (root / "summary.json").write_text(json.dumps({"fork_commit": RUN_ID}))
            (root / "triage.json").write_text(json.dumps([triage()]))
            preview = root / "preview"
            with patch.object(poster.subprocess, "run", side_effect=AssertionError("network called")):
                poster.main(["--report", str(root / "results.json"), "--triage", str(root / "triage.json"),
                             "--non-security-issue", "10", "--security-issue", "11",
                             "--preview-dir", str(preview)])
            self.assertTrue((preview / "non-security" / "123-01-of-01.md").exists())
            self.assertFalse((preview / "posting-log.json").exists())


if __name__ == "__main__":
    unittest.main()
