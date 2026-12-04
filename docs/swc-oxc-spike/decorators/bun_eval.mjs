try {
  new Function(`function d(v,c){}; @d class A {};`);
  console.log("Function ctor: parsed");
} catch (e) {
  console.log("Function ctor:", e.constructor.name, e.message.slice(0, 60));
}
try {
  console.log("eval:", eval(`(function d(v,c){}; @d class A {}; "parsed")`));
} catch (e) {
  console.log("eval:", e.constructor.name, e.message.slice(0, 60));
}
