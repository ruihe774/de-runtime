const log = [];
function probe(value, ctx) {
  log.push(
    `${ctx.kind}:${String(ctx.name)} addInit=${typeof ctx.addInitializer} meta=${typeof ctx.metadata} accessGet=${typeof ctx.access?.get}`,
  );
  if (ctx.kind === "class" && ctx.metadata) ctx.metadata.who = "x";
  if (ctx.kind === "field" && typeof ctx.addInitializer === "function") {
    ctx.addInitializer(function () {
      log.push(`field-addInit this.tag=${this?.tag}`);
    });
  }
  if (ctx.kind === "method" && typeof ctx.addInitializer === "function") {
    ctx.addInitializer(function () {
      log.push(`method-addInit this.tag=${this?.tag}`);
    });
  }
  return value;
}
class C {
  tag = "T";
  @probe m() {}
  @probe f = 1;
  @probe accessor acc = 2;
}
const c = new C();
log.push(
  `Symbol.metadata=${typeof Symbol.metadata} Cmeta=${typeof Symbol.metadata === "symbol" ? JSON.stringify(C[Symbol.metadata]) : "n/a"}`,
);
console.log(log.join("\n"));
