const cases = [
  ["///test", "http://example.org/"],
  ["///test", "http://example.org"],
  ["////test", "http://example.org/"],
  ["///about", "https://example.com/"],
];
for (const [input, base] of cases) {
  try {
    console.log(JSON.stringify(input), JSON.stringify(base), "=>", new URL(input, base).href);
  } catch (e) {
    console.log(JSON.stringify(input), JSON.stringify(base), "=> THROWS", String(e));
  }
}
