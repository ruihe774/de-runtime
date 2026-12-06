/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// Intl.v8BreakIterator is removed, but stays reachable through Deno.x.symbols.v8BreakIterator.
const sym = Deno.x.symbols.v8BreakIterator;
if (typeof sym !== "symbol") throw new Error("not a symbol");
if ("v8BreakIterator" in Intl)
  throw new Error("Intl.v8BreakIterator must be removed");
const Ctor = Intl[sym];
if (typeof Ctor !== "function") throw new Error("missing Intl[symbol]");
const bi = new Ctor("en", { type: "word" });
bi.adoptText("a b");
if (bi.next() !== 1) throw new Error("unexpected break");
if (
  Object.keys(Intl).length !== 0 ||
  Object.getOwnPropertyDescriptor(Intl, sym).enumerable
) {
  throw new Error("enumerable");
}
console.log("ok");
