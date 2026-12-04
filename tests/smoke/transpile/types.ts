interface Point {
  x: number;
  y?: number;
  readonly [k: string]: unknown;
}
type Pair<T, U = T> = [T, U];
type Fn = <T>(a: T) => T;
declare const maybeGlobal: number;
declare function declared(x: string): void;
declare namespace Declared {
  const v: number;
}
function id<T extends object | string>(a: T): T {
  return a;
}
function over(a: string): string;
function over(a: number): number;
function over(a: any): any {
  return a;
}
function opt(a: number, b?: string, ...rest: number[]): string {
  return a + String(b) + rest.length;
}
abstract class Base {
  abstract name(): string;
  hello(): string {
    return "hi " + this.name();
  }
}
class Impl extends Base implements Point {
  [k: string]: unknown;
  x!: number;
  declare y?: number;
  static readonly S: number = 3;
  name(): string {
    return "impl";
  }
}
const v = { a: 1 } as const;
const n = (null as unknown as string | null)!;
const s = { k: 1 } satisfies Record<string, number>;
const arrow = <T>(a: T): T => a;
const p: Pair<number> = [1, 2];
const q = <number>(<unknown>5);
let w = id("w") as string;
const i = new Impl();
console.log(over("a"), over(2), opt(1), opt(1, "b", 2, 3), i.hello(), Impl.S);
console.log(Object.hasOwn(i, "x"), Object.hasOwn(i, "y"), "y" in i);
console.log(
  JSON.stringify(v),
  n,
  JSON.stringify(s),
  arrow(4),
  p.join(),
  q,
  w,
  typeof maybeGlobal === "undefined",
);
console.log("ok types");
