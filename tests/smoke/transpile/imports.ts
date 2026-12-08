import type { Thrown } from "./throwing.ts";
import { type ThrownT } from "./throwing.ts";
import type * as NS from "./throwing.ts";
import type Def from "./throwing.ts";
import { type I, value, C } from "./typeonly_exports.ts";
import "./sideeffect.ts";
import { ThrownClass } from "./throwing.ts";
// ThrownClass is used only as a type below, so the import is elided.
let a: Thrown | undefined;
let b: ThrownT = "s";
let c: NS.Thrown | undefined;
let d: Def | undefined;
let e: I = { a: 1 };
let f: ThrownClass | undefined;
export type { I };
export { type T } from "./typeonly_exports.ts";
console.log(
  value,
  new C().x,
  (globalThis as any).sideEffectRan,
  a,
  b,
  c,
  d,
  e.a,
  f,
);
console.log("ok imports");
