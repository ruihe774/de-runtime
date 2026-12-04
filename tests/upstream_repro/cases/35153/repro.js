// Issue 35153: same source with a .js extension; expected to be a syntax error.
let a = (0,);
console.log("js-before");
(a,) = 1;
console.log("js-after", a);
