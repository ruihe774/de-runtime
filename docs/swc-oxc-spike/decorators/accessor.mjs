function dec(value, context) {
  console.log(
    "accessor decorator:",
    context.kind,
    context.name,
    Object.keys(value),
  );
  return {
    get() {
      return value.get.call(this) * 2;
    },
    set(v) {
      value.set.call(this, v);
    },
    init(v) {
      return v + 1;
    },
  };
}
class C {
  @dec accessor n = 10;
}
const c = new C();
console.log("accessor n:", c.n);
