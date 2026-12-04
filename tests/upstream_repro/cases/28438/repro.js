// Adapted from denoland/deno#28438 plain-subclass repro (makeSafe is internal).
class SafeURL extends URL {}
Object.defineProperties(
  SafeURL.prototype,
  Object.getOwnPropertyDescriptors(URL.prototype),
);
Object.setPrototypeOf(SafeURL.prototype, null);
Object.freeze(SafeURL.prototype);
Object.freeze(SafeURL);

const u = new SafeURL("https://example.com/path?q=1");
console.log("constructed ok:", u instanceof URL, Object.getPrototypeOf(SafeURL.prototype));
try {
  console.log("href:", u.href);
  console.log("RESULT: getter succeeded");
} catch (e) {
  console.log("RESULT: getter threw", e.constructor.name, e.code, e.message);
}
try {
  u.href = "https://example.com/other";
  console.log("RESULT: setter succeeded:", u.href);
} catch (e) {
  console.log("RESULT: setter threw", e.constructor.name, e.code, e.message);
}
try {
  console.log("toString:", u.toString());
} catch (e) {
  console.log("RESULT: toString threw", e.constructor.name, e.code, e.message);
}
// Positive control: a plain URL instance is branded.
const plain = new URL("https://example.com/");
console.log("plain href:", plain.href);
