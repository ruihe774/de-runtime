// Mechanism probe for issue 37090: which streaming path loses the BOM?
function run(name, chunks, opts) {
  const d = new TextDecoder("utf-8", opts);
  let out = "";
  for (const c of chunks) out += d.decode(c, { stream: true });
  out += d.decode();
  console.log(`${name}: ${JSON.stringify([...out].map((c) => c.codePointAt(0).toString(16)))}`);
}

const a = [0x61];
const bomb = [0xef, 0xbb, 0xbf, 0x62];
const eacute = [0xc3, 0xa9];
run("ascii-first     (a | BOM b)", [new Uint8Array(a), new Uint8Array(bomb)]);
run("nonascii-first  (é | BOM b)", [new Uint8Array(eacute), new Uint8Array(bomb)]);
run("empty-first     ([] | BOM b)", [new Uint8Array([]), new Uint8Array(bomb)]);
run("bom-first       (BOM | BOM b)", [new Uint8Array([0xef, 0xbb, 0xbf]), new Uint8Array(bomb)]);
run("ascii-first ignoreBOM", [new Uint8Array(a), new Uint8Array(bomb)], { ignoreBOM: true });
