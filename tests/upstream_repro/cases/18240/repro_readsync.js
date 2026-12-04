// Issue 18240 Linux control: Deno.stdin.readSync path.
const c = new Uint8Array(6);
const n = Deno.stdin.readSync(c);
console.log(JSON.stringify({ n, bytes: Array.from(c) }));
