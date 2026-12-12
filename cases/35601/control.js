const enc = new TextEncoder();
await Deno.stdout.write(enc.encode("READY\n"));
const buf = new Uint8Array(256);
const n = await Deno.stdin.read(buf);
const got = n ? new TextDecoder().decode(buf.subarray(0, n)).trim() : "<eof>";
await Deno.stdout.write(enc.encode(`FIRST_READ=[${got}]\n`));
Deno.exit(0);
