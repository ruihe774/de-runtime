const src = "globalThis.__blobLoaded = true; export const x = 42;";
const url = URL.createObjectURL(new Blob([src], { type: "text/javascript" }));
const m = await import(url);
console.log("import ok x=" + m.x + " global=" + globalThis.__blobLoaded);
URL.revokeObjectURL(url);
