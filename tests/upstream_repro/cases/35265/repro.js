// Minimal repro for denoland/deno#35265: URLPattern fails to parse lookarounds.
// Patterns are the four lookaround examples from MDN's URL Pattern API page.
const patterns = [
  ["positive lookahead", "(/a(?=b).*)"],
  ["negative lookahead", "(/a(?!b).*)"],
  ["negative lookbehind", "(/.*(?<!b)a)"],
  ["positive lookbehind", "(/.(?<=b)a)"],
];

let failures = 0;
for (const [name, pathname] of patterns) {
  try {
    const p = new URLPattern({ pathname });
    const matched = p.test("https://example.com/ab");
    console.log(`PARSED ${name}: test(/ab)=${matched}`);
  } catch (e) {
    failures++;
    console.log(`FAILED ${name}: ${e.name}: ${e.message}`);
  }
}

// Positive control: a regexp group without lookaround parses in the same code path.
try {
  const p = new URLPattern({ pathname: "(/a.*)" });
  console.log(`PARSED control: test(/ab)=${p.test("https://example.com/ab")}`);
} catch (e) {
  console.log(`FAILED control: ${e.name}: ${e.message}`);
}

console.log(`failures=${failures}`);
Deno.exit(failures === 0 ? 0 : 1);
