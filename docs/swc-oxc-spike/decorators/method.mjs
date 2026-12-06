function wrap(value, context) {
  console.log(
    "method decorator:",
    context.kind,
    context.name,
    "access:",
    typeof context.access?.get,
  );
  if (context.kind === "method") {
    return function (...args) {
      return value.call(this, ...args) + "!";
    };
  }
  let init;
  context.addInitializer(function () {
    init = this;
    console.log("addInitializer ran for", context.name);
  });
  return value;
}
function fieldDec(value, context) {
  console.log("field decorator:", context.kind, context.name);
  return function (initial) {
    return initial + 1;
  };
}
class C {
  @wrap method() {
    return "m";
  }
  @fieldDec x = 41;
  _y = 1;
  get y() {
    return this._y;
  }
}
const c = new C();
console.log("method:", c.method(), "field x:", c.x);
