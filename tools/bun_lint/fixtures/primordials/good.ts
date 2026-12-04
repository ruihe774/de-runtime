export {};

declare const array: number[];
declare const error: Error;
declare const safeMap: SafeMap<string, number>;
declare const user: { set(v: number): void; length: number; get: () => number };

// Own data properties and `arguments`.
const a = array.length;
const b = "text".length;
const c = error.message + error.name;

// Members of the runtime's own types and of plain objects that happen to share a name.
safeMap.get("a");
const d = safeMap.size;
user.set(1);
const e = user.length + user.get();

// Shadowed globals.
function shadowed(Math: { max(a: number, b: number): number }) {
  return Math.max(1, 2);
}

// Safe iteration and non-built-in iterables.
const set = new SafeSet<number>();
for (const x of set) void x;
for (const x of new SafeArrayIterator(array)) void x;
for (const [key, value] of safeMap) (void key, value);
class Custom implements Iterable<number> {
  // prefer-primordials-typed-ignore-next-line -- defines the iteration protocol
  *[Symbol.iterator]() {
    yield 1;
  }
}
for (const x of new Custom()) void x;
const copy = { ...user };

// Suppressed.
// eslint-disable-next-line deno-internal/prefer-primordials -- the ESLint directive suppresses this pass too
const f = Math.min(1, 2);
// prefer-primordials-typed-ignore-next-line -- fixture
const g = Math.abs(1);

// Types are not values.
type T = ReadonlyArray<Uint8Array> | Map<string, Math>;
interface I {
  m: Array<string>;
}
void [a, b, c, d, e, shadowed, copy, f, g];
export type { T, I };
