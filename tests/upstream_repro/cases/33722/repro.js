// Issue 33722: leading slashes in a file: URL pathname are collapsed.
const inputs = [
  "//foo",
  "\\\\",
  "//\\/",
  "//monkey/..//",
  "/foo",
];

for (const value of inputs) {
  const u = new URL("file:///");
  u.pathname = value;
  console.log(
    "set pathname=" + JSON.stringify(value),
    "| pathname=" + JSON.stringify(u.pathname),
    "| href=" + JSON.stringify(u.href),
  );
}

// Non-file URLs for contrast.
for (const value of ["//foo", "//monkey/..//"]) {
  const u = new URL("https://example.com/");
  u.pathname = value;
  console.log(
    "https set pathname=" + JSON.stringify(value),
    "| pathname=" + JSON.stringify(u.pathname),
    "| href=" + JSON.stringify(u.href),
  );
}
