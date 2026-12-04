// Controls: URL forms that should work normally in the fork
for (const [input, base] of [
  ["//test", "http://example.org/"],
  ["/test", "http://example.org/"],
  ["test", "http://example.org/"],
  ["///test", "file:///tmp/"],
]) {
  try { console.log(JSON.stringify(input), "=>", new URL(input, base).href); }
  catch (e) { console.log(JSON.stringify(input), "=> THROWS", String(e)); }
}
