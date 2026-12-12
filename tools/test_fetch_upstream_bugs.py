#!/usr/bin/env python3
"""Offline fetcher tests: python3 -I tools/test_fetch_upstream_bugs.py."""

import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch


spec = importlib.util.spec_from_file_location(
    "fetch_upstream_bugs", Path(__file__).with_name("fetch_upstream_bugs.py")
)
fetch = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fetch)


def connection(nodes, total, cursor=None):
    return {
        "nodes": nodes,
        "totalCount": total,
        "pageInfo": {"hasNextPage": cursor is not None, "endCursor": cursor},
    }


def issue(number, comments):
    return {
        "number": number,
        "labels": {
            "nodes": [{"name": "bug"}],
            "pageInfo": {"hasNextPage": False},
        },
        "comments": comments,
    }


class FakeAPI:
    def __init__(self, pages):
        self.pages = iter(pages)
        self.calls = []

    def query(self, query, variables):
        self.calls.append(dict(variables))
        return next(self.pages)


class FetchTests(unittest.TestCase):
    def test_all_open_filter_and_empty_result(self):
        api = FakeAPI([{"repository": {"issues": connection([], 0)}}])
        self.assertEqual(fetch.collect(api, "a", "b", None), ([], [], [0]))
        self.assertIsNone(api.calls[0]["labels"])

    def test_optional_label_filter(self):
        api = FakeAPI([{"repository": {"issues": connection([], 0)}}])
        fetch.collect(api, "a", "b", "bug")
        self.assertEqual(api.calls[0]["labels"], ["bug"])

    def test_issue_and_comment_pagination(self):
        api = FakeAPI([
            {"repository": {"issues": connection([
                issue(1, connection([{"id": "a"}], 2, "c1")),
            ], 2, "p1")}},
            {"repository": {"issue": {"comments": connection([{"id": "b"}], 2)}}},
            {"repository": {"issues": connection([issue(2, connection([], 0))], 2)}},
        ])
        rows, warnings, totals = fetch.collect(api, "a", "b", None)
        self.assertEqual([row["number"] for row in rows], [1, 2])
        self.assertEqual(len(rows[0]["comments"]), 2)
        self.assertEqual(warnings, [])
        self.assertEqual(totals, [2, 2])
        self.assertEqual(api.calls[1]["after"], "c1")
        self.assertEqual(api.calls[2]["after"], "p1")

    def test_partition_covers_every_issue_and_caps_batches(self):
        rows = [{"number": i, "body": "x" * (i % 53)} for i in range(1374)]
        batches = fetch.partition(rows, 48)
        self.assertEqual(len(batches), 29)
        self.assertTrue(all(0 < len(batch) <= 48 for batch in batches))
        self.assertEqual(sorted(row["number"] for batch in batches for row in batch), list(range(1374)))

    def test_empty_partition(self):
        self.assertEqual(fetch.partition([], 48), [])

    def test_repeated_cursor_rejected(self):
        seen = set()
        page = connection([], 1, "same")
        fetch.next_cursor(page, seen)
        with self.assertRaises(RuntimeError):
            fetch.next_cursor(page, seen)

    def test_duplicate_issue_rejected(self):
        api = FakeAPI([{"repository": {"issues": connection([
            issue(1, connection([], 0)), issue(1, connection([], 0)),
        ], 2)}}])
        with self.assertRaisesRegex(RuntimeError, "Duplicate issue"):
            fetch.collect(api, "a", "b", None)

    def test_duplicate_comments_rejected(self):
        api = FakeAPI([{"repository": {"issues": connection([
            issue(1, connection([{"id": "a"}, {"id": "a"}], 2)),
        ], 1)}}])
        with self.assertRaisesRegex(RuntimeError, "Duplicate comments"):
            fetch.collect(api, "a", "b", None)

    def test_changed_issue_count_warns(self):
        api = FakeAPI([{"repository": {"issues": connection([issue(1, connection([], 0))], 2)}}])
        self.assertTrue(fetch.collect(api, "a", "b", None)[1])

    def test_changed_comment_count_warns(self):
        api = FakeAPI([{"repository": {"issues": connection([issue(1, connection([], 1))], 1)}}])
        self.assertTrue(fetch.collect(api, "a", "b", None)[1])

    def test_never_overwrites(self):
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / "saved"
            target.write_text("keep")
            with self.assertRaises(FileExistsError):
                fetch.write_json(target, {"new": 1})
            self.assertEqual(target.read_text(), "keep")

    def test_partial_graphql_response_rejected_and_retried(self):
        valid = subprocess.CompletedProcess([], 0, json.dumps({"data": {"ok": True}}), "")
        partial = subprocess.CompletedProcess([], 0, json.dumps({
            "data": {"partial": True}, "errors": [{"message": "temporary"}],
        }), "")
        with tempfile.TemporaryDirectory() as tmp:
            with patch.object(fetch.subprocess, "run", side_effect=[partial, valid]) as run:
                with patch.object(fetch.time, "sleep"):
                    self.assertEqual(fetch.GitHub(Path(tmp)).query("query {}", {}), {"ok": True})
            self.assertEqual(run.call_count, 2)
            self.assertTrue((Path(tmp) / "request-0001" / "response.json").exists())

    def test_exhausted_retries_fail(self):
        failing = subprocess.CompletedProcess([], 1, "", "temporary failure")
        with tempfile.TemporaryDirectory() as tmp:
            with patch.object(fetch.subprocess, "run", return_value=failing) as run:
                with patch.object(fetch.time, "sleep"):
                    with self.assertRaisesRegex(RuntimeError, "failed after 5 attempts"):
                        fetch.GitHub(Path(tmp)).query("query {}", {})
            self.assertEqual(run.call_count, 5)


if __name__ == "__main__":
    unittest.main()
