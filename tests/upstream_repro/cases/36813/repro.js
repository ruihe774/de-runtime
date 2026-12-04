// console.table() integer-alignment probe for issue 36813.
//
// table.rs::is_integer_like(s) approximates Number.isInteger(Number(s)):
// it strips a leading '+'/'-' BEFORE checking 0x/0o/0b and then parses with
// u128. JS Number() does not accept signed radix literals, and finite hex
// values can exceed u128.
//
// console.table() stringifies string cells with quotes, so this probe feeds
// the helper bare cell text through Map values whose Deno.customInspect hook
// returns the string to be rendered (custom inspect output is not quoted).
const CI = Symbol.for("Deno.customInspect");
class Bare {
  constructor(value) { this.value = value; }
  [CI]() { return this.value; }
}

console.log("== signed radix cell text: JS says NaN -> column must be LEFT aligned ==");
console.table(new Map([["a", new Bare("-0x1")], ["b", new Bare("+0x10")]]));

console.log("== huge finite hex cell text: JS Number is a finite integer -> RIGHT aligned ==");
console.table(new Map([
  ["a", new Bare("0x1" + "0".repeat(40))],
  ["b", new Bare("1")],
]));

console.log("== control: decimal integers -> RIGHT aligned ==");
console.table(new Map([["a", new Bare("1")], ["b", new Bare("-2")]]));

console.log("== JS Number() facts ==");
for (
  const s of ["-0x1", "+0x10", "-0b10", "+0o7", "0x1" + "0".repeat(40), "1"]
) {
  const shown = s.length > 20 ? s.slice(0, 12) + "..." : s;
  console.log(
    JSON.stringify(shown),
    "Number =", Number(s),
    "isInteger =", Number.isInteger(Number(s)),
  );
}
