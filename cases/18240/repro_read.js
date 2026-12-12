// Issue 18240 Linux control: reading non-ASCII UTF-8 from a pipe through
// Deno.stdin.read should return the UTF-8 bytes.
const c = new Uint8Array(6);
const n = await Deno.stdin.read(c);
console.log(JSON.stringify({ n, bytes: Array.from(c) }));
