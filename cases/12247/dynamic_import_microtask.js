const src = "export const x = 7;";
const url = URL.createObjectURL(new Blob([src], { type: "text/javascript" }));
const p = import(url);
await Promise.resolve();
URL.revokeObjectURL(url);
try {
  const m = await p;
  console.log("import ok x=" + m.x);
} catch (e) {
  console.log("import failed: " + e.name + ": " + e.message);
  Deno.exitCode = 3;
}
