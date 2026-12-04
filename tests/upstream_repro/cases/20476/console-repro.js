// Same test through console.log (the issue's REPL path), for denoland/deno#20476.
function show(label, make) {
  try {
    console.log(label + ":");
    console.log(make());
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
