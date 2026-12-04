const src = "globalThis.__blobLoaded = true; export const x = 42;";
const url = URL.createObjectURL(new Blob([src], { type: "text/javascript" }));
console.log("url=" + url);
const p = import(url);
URL.revokeObjectURL(url);
try {
  const m = await p;
  console.log("import ok x=" + m.x + " global=" + globalThis.__blobLoaded);
} catch (e) {
  console.log("import failed: " + e.name + ": " + e.message);
  Deno.exitCode = 3;
}
