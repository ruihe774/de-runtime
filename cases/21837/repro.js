// Issue 21837: cooked read then raw-mode read on a terminal.
// Adapted from the original TypeScript repro (same calls), run under a PTY.
let a = new Uint8Array(2), b = new Uint8Array(2);
Deno.stdin.readSync(a);
Deno.stdin.setRaw(true);
Deno.stdin.readSync(b);
console.log(a);
console.log(b);
