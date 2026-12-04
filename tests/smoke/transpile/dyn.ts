const a = await import("./dyn_target.ts");
const name = "dyn_target";
const b = await import(`./${name}.ts`);
const c: typeof import("./dyn_target.ts") = b;
console.log(
  a.val,
  b.val,
  a === b,
  c.fn(2),
  (await import("./ext_cts.cts")).fromCts(9),
);
console.log("ok dyn");
