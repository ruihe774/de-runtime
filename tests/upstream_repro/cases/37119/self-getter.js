// Adapted from denoland/deno#37119 (issue body), run with `de-runtime run --no-prompt`.
// Reads the `self` getter from globalThis and calls it with several receivers.
const getSelf = Object.getOwnPropertyDescriptor(globalThis, "self").get;

for (const [label, receiver] of [
  ["global", globalThis],
  ["null", null],
  ["undefined", undefined],
  ["object", {}],
  ["number", 0],
  ["string", "x"],
  ["function", function () {}],
]) {
  try {
    const result = getSelf.call(receiver);
    console.log(label + ": " + (result === globalThis ? "globalThis" : "other value"));
  } catch (error) {
    console.log(label + ": " + error.name);
  }
}
