// Issue 23881: primitive literal as arrow-function parameter.
// Original repro: `(0) => 1` in a .ts script and in the REPL.
const f = (0) => 1;
console.log(typeof f);
