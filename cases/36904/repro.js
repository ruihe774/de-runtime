// Issue 36904: Headers must reject values containing CR/LF even when the
// value also has leading/trailing HTTP whitespace. Per Fetch:
// normalize value (strip leading/trailing HTTP whitespace) then throw
// TypeError if it still contains 0x00/CR/LF.
const cases = [
  ["bare CR", "a\rb"],
  ["leading-space CR", " a\rb"],
  ["bare LF", "a\nb"],
  ["leading-space LF", " a\nb"],
  ["trailing-space LF", "a\nb "],
  ["tab + CR", "\ta\rb"],
  ["space + bare CR after trim", " \ra\rb "],
  // controls that should be accepted after trimming
  ["plain", "abc"],
  ["leading space", " abc"],
  ["trailing space", "abc "],
  ["trailing CR", "abc\r"],
];

for (const [label, value] of cases) {
  let result;
  try {
    const headers = new Headers();
    headers.append("x", value);
    result = JSON.stringify(headers.get("x"));
  } catch (error) {
    result = error.name;
  }
  console.log(`${label} ${JSON.stringify(value)} -> ${result}`);
}

// constructor init path
try {
  const h = new Headers([["y", " a\rb"]]);
  console.log(`ctor array -> ${JSON.stringify(h.get("y"))}`);
} catch (error) {
  console.log(`ctor array -> ${error.name}`);
}
try {
  const h = new Headers({ y: " a\rb" });
  console.log(`ctor record -> ${JSON.stringify(h.get("y"))}`);
} catch (error) {
  console.log(`ctor record -> ${error.name}`);
}
// set path
try {
  const h = new Headers();
  h.set("z", " a\rb");
  console.log(`set -> ${JSON.stringify(h.get("z"))}`);
} catch (error) {
  console.log(`set -> ${error.name}`);
}
