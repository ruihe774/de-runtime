const log: string[] = [];
function t(n: string, v: unknown) {
  log.push(n);
  return v;
}
class Base {
  constructor() {
    log.push("Base ctor");
  }
}
class Derived extends Base {
  a = t("field a", 1);
  constructor(
    public x: number,
    private y: string,
    readonly z = t("default z", 3),
    w?: number,
  ) {
    super();
    log.push(
      "Derived body x=" +
        this.x +
        " y=" +
        this.y +
        " z=" +
        this.z +
        " a=" +
        this.a,
    );
  }
  b = t("field b", 2);
  getY() {
    return this.y;
  }
}
const d = new Derived(1, "yy");
console.log(log.join(" | "));
console.log(JSON.stringify(Object.keys(d)), d.getY());
class Plain {
  constructor(public readonly p: number) {}
}
console.log(JSON.stringify(new Plain(7)));
console.log("ok param_props");
