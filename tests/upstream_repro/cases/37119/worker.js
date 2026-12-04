// Worker-context check for denoland/deno#37119: the same receiver validation is
// expected of WorkerGlobalScope's `self` getter.
const getSelf = Object.getOwnPropertyDescriptor(globalThis, "self").get;
const out = [];
for (const [label, receiver] of [
  ["global", globalThis],
  ["null", null],
  ["object", {}],
  ["number", 0],
]) {
  try {
    const value = getSelf.call(receiver);
    out.push(label + ": " + (value === globalThis ? "globalThis" : "other value"));
  } catch (error) {
    out.push(label + ": " + error.name);
  }
}
postMessage(out.join("\n"));
