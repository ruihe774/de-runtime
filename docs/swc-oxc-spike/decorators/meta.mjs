console.log("Symbol.metadata before:", Symbol.metadata);
function dec(value, ctx) {
  ctx.metadata.tag = "tagged";
  if (ctx.kind === "class") ctx.metadata.cls = ctx.name;
}
@dec
class C {
  @dec method() {}
}
console.log("Symbol.metadata after:", Symbol.metadata);
console.log(
  "C[Symbol.metadata]:",
  typeof Symbol.metadata === "symbol" ? C[Symbol.metadata] : "no symbol",
);
