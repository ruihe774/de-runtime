// Minimal repro for URL opaque-path roundtripping.
// Expected values come from the WPT url tests vendored in this repo
// (tests/wpt/suite/url/resources/urltestdata.json and setters_tests.json),
// which encode the spec change linked by the issue.

const failures = [];
function check(name, actual, expected) {
  const ok = actual === expected;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}`);
  console.log(`  expected: ${JSON.stringify(expected)}`);
  console.log(`  actual:   ${JSON.stringify(actual)}`);
  if (!ok) failures.push(name);
}

// 1. Parsing: spaces in an opaque path are percent-encoded when the URL also
//    has a query or fragment, so serialization & re-parsing cannot lose them.
check(
  "parse opaque path with trailing spaces + query",
  new URL("non-special:opaque  ?hi").href,
  "non-special:opaque %20?hi",
);
check(
  "parse opaque path with trailing spaces + fragment",
  new URL("non-special:opaque  #hi").href,
  "non-special:opaque %20#hi",
);

// 2. Setters: removing the query/fragment leaves trailing spaces at the end
//    of the opaque path; they must be percent-encoded or a reparse strips
//    them (the roundtrip the issue asks for).
let u = new URL("data:space ?query");
const pathBefore = u.pathname; // "space "
u.search = "";
check("search='' on opaque path roundtrips href", u.href, "data:space%20");
check("search='' keeps path data after reparse", new URL(u.href).pathname, pathBefore);

u = new URL("data:space  ?query#fragment");
u.search = "";
check("search='' keeps one trailing space as %20 before fragment", u.href, "data:space %20#fragment");

u = new URL("data:space  ?query#fragment");
u.hash = "";
check("hash='' keeps one trailing space as %20 before query", u.href, "data:space %20?query");

console.log(failures.length === 0 ? "ALL PASS" : `${failures.length} FAILURE(S)`);
Deno.exit(failures.length === 0 ? 0 : 1);
