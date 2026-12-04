const enc = new TextEncoder();
const reader = Deno.stdin.readable.getReader();
const p = reader.read();
p.then(
  (r) => {
    const v = r.value ? new TextDecoder().decode(r.value).trim() : "<closed>";
    Deno.stdout.write(enc.encode(`READER_RESOLVED=[${v}] done=${r.done}\n`));
  },
  (e) => {
    Deno.stdout.write(enc.encode(`READER_REJECTED=[${e?.name}:${e?.message}]\n`));
  },
);
await Deno.stdout.write(enc.encode("READY\n"));
setTimeout(async () => {
  await reader.cancel();
  await Deno.stdout.write(enc.encode("CANCELLED\n"));
  const buf = new Uint8Array(256);
  const n = await Deno.stdin.read(buf);
  const got = n ? new TextDecoder().decode(buf.subarray(0, n)).trim() : "<eof>";
  await Deno.stdout.write(enc.encode(`SECOND_READ=[${got}]\n`));
  Deno.exit(0);
}, 200);
