export {};

declare const u8: Uint8Array;
declare const view: ArrayBufferView;
declare const map: Map<string, number>;
declare const array: number[];
declare const text: string;

// global
const a = Math.max(1, 2); // expect: global
const b = globalThis.Array; // expect: global
const c = new Uint8Array(1); // expect: global

// member: accessors and methods of built-in prototypes
u8.set([1]); // expect: member
const d = u8.length; // expect: member
const e = u8.subarray(1); // expect: member
const f = view.byteLength; // expect: member
map.get("a"); // expect: member
const g = map.size; // expect: member
array.push(1); // expect: member
const h = text.slice(1); // expect: member

// iterate
for (const x of array) void x; // expect: iterate
const i = [...text]; // expect: iterate
const [j, k] = array; // expect: iterate
function* gen() {
  yield* map; // expect: iterate
}

// directives: a reason is required, and a directive that suppresses nothing is an error
// prefer-primordials-typed-ignore-next-line // expect: directive
u8.fill(0);
// prefer-primordials-typed-ignore-next-line -- nothing below it to suppress // expect: directive
const unused = 1;
void [a, b, c, d, e, f, g, h, i, j, k, gen, unused];
