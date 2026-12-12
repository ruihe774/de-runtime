const parse = URL.parse;
try {
  console.log("unbound ok: " + parse("https://example.com/").href);
} catch (error) {
  console.log("unbound error: " + error.name + ": " + error.message);
}
console.log("direct ok: " + URL.parse("https://example.com/").href);
class MyURL extends URL {}
try {
  const u = MyURL.parse("https://example.com/");
  console.log("subclass: instanceof MyURL=" + (u instanceof MyURL) + " instanceof URL=" + (u instanceof URL) + " ctor=" + u.constructor.name);
} catch (error) {
  console.log("subclass error: " + error.name + ": " + error.message);
}
