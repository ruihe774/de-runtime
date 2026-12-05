/* eslint-disable no-console -- CLI script: stdout is its interface */
// Copyright 2018-2026 the Deno authors. MIT license.
// Port of the unit tests in upstream tests/util/lib/wildcard.rs.
// Run: target/debug/de-runtime run -A tests/specs_runner/wildcard_test.js
import { wildcardMatch, wildcardMatchDetailed } from "./wildcard.js";

let failed = 0;
function check(pattern, text, expected) {
  const ok = wildcardMatchDetailed(pattern, text) === null;
  if (ok !== expected) {
    failed++;
    console.error(
      `FAIL: ${JSON.stringify(pattern)} vs ${JSON.stringify(
        text,
      )}: expected ${expected}`,
    );
  }
}

// parse error
try {
  wildcardMatchDetailed("[UNORDERED_START]\ntesting\ntesting", "x");
  failed++;
  console.error("FAIL: missing [UNORDERED_END] must throw");
} catch (e) {
  if (!String(e.message).includes("Could not find [UNORDERED_END]")) failed++;
}

for (const [p, t, e] of [
  ["foobarbaz", "foobarbaz", true],
  ["[WILDCARD]", "foobarbaz", true],
  ["foobar", "foobarbaz", false],
  ["foo[WILDCARD]baz", "foobarbaz", true],
  ["foo[WILDCARD]baz", "foobazbar", false],
  ["foo[WILDCARD]baz[WILDCARD]qux", "foobarbazqatqux", true],
  ["foo[WILDCARD]", "foobar", true],
  ["foo[WILDCARD]baz[WILDCARD]", "foobarbazqat", true],
  ["foo[WILDCARD]\nbaz[WILDCARD]\n", "foobar\nbazqat\n", true],
  ["foo[WILDCARD]\nbaz[WILDCARD]\n", "foobar\r\nbazqat\r\n", true],
  ["foo[WILDCARD]\r\nbaz[WILDCARD]\n", "foobar\nbazqat\r\n", true],
  ["foo[WILDCARD]\r\nbaz[WILDCARD]\r\n", "foobar\nbazqat\n", true],
  ["foo[WILDCARD]\r\nbaz[WILDCARD]\r\n", "foobar\r\nbazqat\r\n", true],
])
  check(p, t, e);

const multiline = "[WILDCARD]\nfoo:\n[WILDCARD]baz[WILDCARD]";
const build = (input, lead) =>
  `${lead === undefined ? "" : lead + "\n"}foo:\nquuz ${input} corge\ngrault`;
check(multiline, build("baz", "QUX=quux"), true);
check(multiline, build("baz"), false);
check(multiline, build("garply", "QUX=quux"), false);
check(multiline, build("garply"), false);

check("foo[WILDLINE]baz", "foobarbaz", true);
check("foo[WILDLINE]bar", "foobarbar", true);
check("foo[WILDLINE]baz", "fooba\nrbaz", false);
check("foo[WILDLINE]", "foobar", true);

check("foo[WILDCHARS(3)]baz", "foobarbaz", true);
check("foo[WILDCHARS(4)]baz", "foobarbaz", false);
check("foo[WILDCHARS(2)]baz", "foobarbaz", false);
check("foo[WILDCHARS(1)]baz", "foobarbaz", false);
check("foo[WILDCHARS(20)]baz", "foobarbaz", false);
check("foo[WILDCHAR]arbaz", "foobarbaz", true);

check("[UNORDERED_START]\nB\nA\n[UNORDERED_END]\n", "A\nB\n", true);
check("[UNORDERED_START]\nBa\nA\n[UNORDERED_END]\n", "A\nB\n", false);
check("[UNORDERED_START]\nB\nA\nC\n[UNORDERED_END]\n", "A\nB\n", false);
check(
  "[UNORDERED_START]\nB[WILDLINE]\nA\n[UNORDERED_END]\n",
  "A\nBxyz\n",
  true,
);

check("[# comment]\nfoo\n", "foo\n", true);
check("foo\n", "foo", false);

// plain patterns compare exactly (no CRLF normalization), like upstream
if (wildcardMatch("a\n", "a\r\n") === null) {
  failed++;
  console.error("FAIL: plain patterns must compare exactly");
}

if (failed) {
  console.error(`${failed} wildcard checks failed`);
  Deno.exit(1);
}
console.log("wildcard: ok");
