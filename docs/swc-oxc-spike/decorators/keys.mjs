Symbol.metadata = Symbol.metadata ?? Symbol("Symbol.metadata");
function probe(v, ctx) {
  console.log(
    ctx.kind,
    String(ctx.name),
    "keys:",
    Object.keys(ctx).sort().join(","),
    "static:",
    ctx.static,
    "private:",
    ctx.private,
    "metadata-tag-test",
  );
  if (ctx.kind === "class") ctx.metadata.fromClass = true;
  if (ctx.kind === "method") ctx.metadata.fromMethod = ctx.name;
  return v;
}
class C {
  @probe static sm() {}
  @probe im() {}
  @probe field = 1;
  @probe accessor acc = 2;
  @probe #priv() {}
}
@probe
class D {}
console.log("D metadata via Symbol.metadata:", D[Symbol.metadata]);
console.log("C metadata via Symbol.metadata:", C[Symbol.metadata]);
