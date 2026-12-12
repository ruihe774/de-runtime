// Probes denoland/deno#28395 ("Ensure opaque URL paths always roundtrip").
// Roundtrip means: parse(input).href, reparsed, yields the same serialization.
// The issue body gives no concrete input, so this scans opaque-path shapes
// (non-special schemes, including dot segments and leading slash runs).
const schemes = ["a", "web+demo", "foo", "x-y"];
const paths = [
  "",
  "/",
  "//",
  "///",
  "/.",
  "/./",
  "/..",
  "/../",
  ".",
  "..",
  ".//x",
  "..//x",
  "/.//x",
  "/..//x",
  "/.//",
  "/..//",
  "/.///x",
  "/path/..//x",
  "/path/../..//x",
  "/path/././/x",
  "/%2e//x",
  "/%2e%2e//x",
  "/%2E//x",
  "/%2E%2E//x",
  "/x//y",
  "/x/../..//y",
  "x",
  "x y",
  "x/",
  "x//",
  "\\x",
  "/\\x",
  "/.\\x",
  "//x",
  "/.//x?q",
  "/.//x#f",
  "/.//x?q#f",
];
const suffixes = ["", "?q", "#f", "?q#f", "?", "#"];

let checked = 0;
const mismatches = [];
for (const scheme of schemes) {
  for (const path of paths) {
    const input = scheme + ":" + path;
    let first;
    try {
      first = new URL(input).href;
    } catch {
      continue;
    }
    checked++;
    const second = new URL(first).href;
    if (first !== second) {
      mismatches.push({ input, first, second });
    }
  }
}
for (const suffix of suffixes) {
  const input = "a:x" + suffix;
  try {
    const first = new URL(input).href;
    checked++;
    const second = new URL(first).href;
    if (first !== second) {
      mismatches.push({ input, first, second });
    }
  } catch {
    // not parseable
  }
}

// Serialization stability of API-created opaque URLs: removing query/fragment
// can expose a trailing space in the opaque path.
const apiCases = [
  ["a:b ?q", (u) => { u.search = ""; }],
  ["a:b #f", (u) => { u.hash = ""; }],
  ["a:b ?q#f", (u) => { u.search = ""; u.hash = ""; }],
  ["a:b?q", (u) => { u.pathname = "c "; }],
  ["a:b", (u) => { u.pathname = "c "; }],
  ["a:b", (u) => { u.protocol = "c"; }],
  ["a:b", (u) => { u.href = "c:d"; }],
];
for (const [input, mutate] of apiCases) {
  const u = new URL(input);
  mutate(u);
  const first = u.href;
  const second = new URL(first).href;
  checked++;
  if (first !== second) {
    mismatches.push({ input, mutate: mutate.toString(), first, second });
  }
}

console.log(JSON.stringify({ checked, mismatchCount: mismatches.length }));
for (const mismatch of mismatches) {
  console.log("MISMATCH", JSON.stringify(mismatch));
}
