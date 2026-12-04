// Issue 35153: trailing comma in a parenthesized expression.
// The issue reports `.ts` accepts `let a = (0,)` and `(a,) = 1`,
// while `.js` rejects them.
let a = (0,);
console.log("ts-before");
(a,) = 1;
console.log("ts-after", a);
