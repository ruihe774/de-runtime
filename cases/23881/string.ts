// Issue 23881 variant: string primitive literal as the parameter.
const f = ("x") => 1;
console.log(typeof f);
