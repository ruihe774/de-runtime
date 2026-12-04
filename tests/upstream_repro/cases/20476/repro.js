// Inspect intrinsic instances whose prototype has been set to null.
// Mirrors the five cases in denoland/deno#20476.
function show(label, make) {
  try {
    const value = make();
    const text = Deno.inspect(value, { colors: false });
    console.log(`${label}: ${text}`);
  } catch (e) {
    console.log(`${label}: THREW ${e.name}: ${e.message}`);
  }
}

show("Map", () => Object.setPrototypeOf(new Map([[1, 2]]), null));
show("Set", () => Object.setPrototypeOf(new Set([1]), null));
show("Uint8Array", () =>
  Object.setPrototypeOf(new Uint8Array([1, 2]), null));
show("ArrayBuffer", () => Object.setPrototypeOf(new ArrayBuffer(10), null));
show("Error", () => Object.setPrototypeOf(new Error("oops"), null));

// Positive controls: the same values with their normal prototypes.
console.log("--- controls (normal prototypes) ---");
show("Map normal", () => new Map([[1, 2]]));
show("Set normal", () => new Set([1]));
show("Uint8Array normal", () => new Uint8Array([1, 2]));
show("ArrayBuffer normal", () => new ArrayBuffer(10));
show("Error normal", () => new Error("oops"));
