// Adapted from denoland/deno#31760. The original runner fetched
// urltestdata.json from raw.githubusercontent.com (not allowed here); this
// version reads the vendored WPT suite copy instead. Two checks are run:
//   1. reporter: the checking logic from the issue body, adapted only to read
//      the local JSON.
//   2. spec: the URL-API equivalent of WPT's a-element.js, skipping the cases
//      WPT skips (relativeTo === "any-base", data:/javascript: base, null base
//      mapped to about:blank) and comparing every listed property.
const dataPath = Deno.args[0];
const raw = JSON.parse(await Deno.readTextFile(dataPath));
const tests = raw.filter((t) => typeof t !== "string");
console.log(`local urltestdata entries: ${tests.length}`);

function checkFailure(test) {
  try {
    if (test.base) new URL(test.input, test.base);
    else new URL(test.input);
    return "Expected to fail but succeeded";
  } catch {
    return null;
  }
}

// ---- reporter's logic (issue body) ----
let passed = 0;
let failed = 0;
const reporterFailures = [];
for (const test of tests) {
  try {
    const url = test.base
      ? new URL(test.input, test.base)
      : new URL(test.input);
    if (test.failure) {
      failed++;
      reporterFailures.push({ test, reason: "Expected to fail but succeeded" });
      continue;
    }
    const errors = [];
    if (test.href && url.href !== test.href) {
      errors.push(`href: expected "${test.href}", got "${url.href}"`);
    }
    if (test.protocol && url.protocol !== test.protocol) {
      errors.push(`protocol: expected "${test.protocol}", got "${url.protocol}"`);
    }
    if (test.hostname !== undefined && url.hostname !== test.hostname) {
      errors.push(`hostname: expected "${test.hostname}", got "${url.hostname}"`);
    }
    if (test.port !== undefined && url.port !== test.port) {
      errors.push(`port: expected "${test.port}", got "${url.port}"`);
    }
    if (test.pathname && url.pathname !== test.pathname) {
      errors.push(`pathname: expected "${test.pathname}", got "${url.pathname}"`);
    }
    if (test.search !== undefined && url.search !== test.search) {
      errors.push(`search: expected "${test.search}", got "${url.search}"`);
    }
    if (test.hash !== undefined && url.hash !== test.hash) {
      errors.push(`hash: expected "${test.hash}", got "${url.hash}"`);
    }
    if (test.username !== undefined && url.username !== test.username) {
      errors.push(`username: expected "${test.username}", got "${url.username}"`);
    }
    if (test.password !== undefined && url.password !== test.password) {
      errors.push(`password: expected "${test.password}", got "${url.password}"`);
    }
    if (errors.length > 0) {
      failed++;
      reporterFailures.push({ test, reason: errors.join("; ") });
    } else {
      passed++;
    }
  } catch (e) {
    if (test.failure) {
      passed++;
    } else {
      failed++;
      reporterFailures.push({
        test,
        reason: `Unexpected error: ${e instanceof Error ? e.message : String(e)}`,
      });
    }
  }
}
console.log("=== reporter logic ===");
console.log(`Total: ${tests.length}`);
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);

// ---- spec/WPT a-element.js semantics via the URL API ----
const PROPS = [
  "href", "protocol", "username", "password", "host", "hostname",
  "port", "pathname", "search", "hash",
];
let specPassed = 0;
let specFailed = 0;
let specSkipped = 0;
const specFailures = [];
for (const expected of tests) {
  if (expected.relativeTo === "any-base") {
    specSkipped++;
    continue;
  }
  if (
    expected.base !== null && typeof expected.base === "string" &&
    (expected.base.startsWith("data:") || expected.base.startsWith("javascript:"))
  ) {
    specSkipped++;
    continue;
  }
  const base = expected.base === null ? "about:blank" : expected.base;
  if (expected.failure) {
    try {
      new URL(expected.input, base);
      specFailed++;
      specFailures.push({
        test: expected,
        reason: "Expected to fail but succeeded",
      });
    } catch (e) {
      if (e instanceof TypeError) specPassed++;
      else {
        specFailed++;
        specFailures.push({ test: expected, reason: `Wrong error: ${e}` });
      }
    }
    continue;
  }
  let url;
  try {
    url = new URL(expected.input, base);
  } catch (e) {
    specFailed++;
    specFailures.push({
      test: expected,
      reason: `Unexpected error: ${e instanceof Error ? e.message : String(e)}`,
    });
    continue;
  }
  const errors = [];
  for (const prop of PROPS) {
    if (!(prop in expected)) continue;
    if (url[prop] !== expected[prop]) {
      errors.push(`${prop}: expected "${expected[prop]}", got "${url[prop]}"`);
    }
  }
  if (errors.length > 0) {
    specFailed++;
    specFailures.push({ test: expected, reason: errors.join("; ") });
  } else {
    specPassed++;
  }
}
console.log("=== spec semantics (URL API, WPT skips applied) ===");
console.log(`Total: ${tests.length}`);
console.log(`Passed: ${specPassed}`);
console.log(`Failed: ${specFailed}`);
console.log(`Skipped: ${specSkipped}`);

function show(label, failures) {
  console.log(`\n--- ${label} first ${Math.min(10, failures.length)} failures ---`);
  for (const { test, reason } of failures.slice(0, 10)) {
    console.log(
      `input=${JSON.stringify(test.input)} base=${JSON.stringify(test.base)}: ${reason}`,
    );
  }
}
show("reporter", reporterFailures);
show("spec", specFailures);
