const text = String.raw`{"a":{"\r":0,"\\":0},"b":{"\r":0,"\"":0}}`;
const o = JSON.parse(text);
console.log(JSON.stringify(Object.keys(o.b)));
console.log(Object.keys(o.b)[1] === '"' ? "OK" : "WRONG");
console.log("expected: " + JSON.stringify(['\r', '"']));
// Sanity: the top-level array form the issue says parses correctly.
const a = JSON.parse(String.raw`[{"\r":1,"\\":1},{"\r":1,"\"":1}]`);
console.log("array-form second keys: " + JSON.stringify(Object.keys(a[1])));
