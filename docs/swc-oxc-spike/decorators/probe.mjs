globalThis.__log = [];
function probe(value, ctx) {
  __log.push(
    `dec kind=${ctx.kind} name=${String(ctx.name)} keys=${Object.keys(ctx).sort().join(",")} metadata=${typeof ctx.metadata} access=${typeof ctx.access?.get}/${typeof ctx.access?.set} static=${ctx.static} private=${ctx.private}`,
  );
  if (ctx.kind === "class") ctx.metadata && (ctx.metadata.who = "class-dec");
  if (ctx.kind === "method")
    return function (...a) {
      return value.call(this, ...a) + "!";
    };
  if (ctx.kind === "field") return (init) => init + 1;
  if (ctx.kind === "accessor")
    return {
      get() {
        return value.get.call(this) + 100;
      },
      set(v) {
        value.set.call(this, v);
      },
      init(v) {
        __log.push(`accessor init ${v}`);
        return v + 1;
      },
    };
  return value;
}
function initProbe(value, ctx) {
  ctx.addInitializer(function () {
    __log.push(`addInitializer this=${this && this.tag}`);
  });
  return value;
}
@probe
class C {
  tag = "inst";
  @probe method() {
    return "m";
  }
  @probe static smethod() {
    return "s";
  }
  @probe field = 41;
  @probe accessor acc = 10;
  @initProbe decoratedField = 1;
}
const c = new C();
__log.push(
  `results method=${c.method()} static=${C.smethod()} field=${c.field} acc=${c.acc}`,
);
__log.push(
  `Symbol.metadata=${typeof Symbol.metadata} classMeta=${typeof Symbol.metadata === "symbol" ? JSON.stringify(C[Symbol.metadata]) : "n/a"}`,
);
console.log(__log.join("\n"));
