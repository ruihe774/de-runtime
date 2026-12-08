class A {
  a = 1;
  b: number;
  c?: number;
  declare d: number;
  static s = "st";
  static t: number;
  ["comp" + 1] = 2;
  #priv = 3;
  getPriv() {
    return this.#priv;
  }
}
const o = new A();
console.log(JSON.stringify(Object.getOwnPropertyNames(o)));
console.log(JSON.stringify(Object.getOwnPropertyDescriptor(o, "a")));
console.log(
  JSON.stringify(Object.getOwnPropertyDescriptor(o, "b")),
  Object.hasOwn(o, "b"),
);
console.log(Object.hasOwn(o, "c"), Object.hasOwn(o, "d"), o.getPriv());
console.log(
  JSON.stringify(
    Object.getOwnPropertyNames(A).filter(
      (k) => k !== "length" && k !== "name" && k !== "prototype",
    ),
  ),
);
class Setter {
  set v(x: number) {
    log.push("setter " + x);
  }
}
const log: string[] = [];
class Sub extends Setter {
  v = 5;
}
new Sub();
console.log(JSON.stringify(log), Object.hasOwn(new Sub(), "v"));
console.log("ok class_fields");
