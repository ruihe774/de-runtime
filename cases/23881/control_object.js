// Issue 23881 variant: non-primitive (identifier/array) parameter works.
const f = (Infinity) => 1;
console.log("identifier-param-ok", typeof f, f());
