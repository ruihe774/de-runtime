enum Num {
  A,
  B,
  C = 10,
  D,
}
enum Str {
  X = "x",
  Y = "y",
}
const enum CE {
  P = 1,
  Q = P << 2,
  R = "r",
}
enum Merge {
  A = 1,
}
enum Merge {
  B = 2,
  C = A | B,
}
enum Computed {
  A = "abc".length,
  B = A * 2,
}
namespace Outer {
  export namespace Inner {
    export const v = 5;
    export function f() {
      return v + 1;
    }
  }
  export let count = 0;
}
namespace Outer.Dotted {
  export const d = Outer.Inner.v * 2;
}
function Fn() {
  return "fn";
}
namespace Fn {
  export const extra = "ns";
}
class Kl {
  static base = 1;
}
namespace Kl {
  export const more = 2;
}
export enum Exported {
  One = 1,
}
console.log(Num.A, Num.C, Num.D, Num[10], Num[11], JSON.stringify(Num));
console.log(Str.X, Str.Y, JSON.stringify(Str), (Str as any)["x"]);
console.log(CE.P, CE.Q, CE.R);
console.log(JSON.stringify(Merge), Computed.B, Exported.One, Exported[1]);
console.log(
  Outer.Inner.f(),
  Outer.Dotted.d,
  ++Outer.count,
  Fn(),
  Fn.extra,
  Kl.base,
  Kl.more,
);
console.log("ok enums");
