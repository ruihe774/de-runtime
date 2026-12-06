interface A {
  a: number;
}
type B = string;
type C = { c: B };
declare const zz: A;
enum E {
  X,
}
function boom(): never {
  const m: B = "msg";
  throw new Error(m);
}
try {
  boom();
} catch (e) {
  const lines = (e as Error)
    .stack!.split("\n")
    .filter((l) => l.includes("sourcemap.ts"));
  for (const l of lines)
    console.log(l.replace(/\(?file:\/\/.*\/(sourcemap\.ts:\d+:\d+)\)?$/, "$1"));
}
