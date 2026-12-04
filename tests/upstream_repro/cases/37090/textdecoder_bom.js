// Adapted from denoland/deno#37090: streaming TextDecoder BOM handling.
// The BOM-seen state must be set on the first decoded item, so a U+FEFF that
// starts a *later* decode() call is ordinary text and must be preserved.
const d = new TextDecoder();
const out =
  d.decode(new Uint8Array([0x61]), { stream: true }) +
  d.decode(new Uint8Array([0xef, 0xbb, 0xbf, 0x62]), { stream: true }) +
  d.decode();
console.log(JSON.stringify([...out].map((c) => c.codePointAt(0).toString(16))));

// Control: a BOM at the very start of the stream is stripped.
const d2 = new TextDecoder();
const out2 =
  d2.decode(new Uint8Array([0xef, 0xbb, 0xbf, 0x61]), { stream: true }) +
  d2.decode(new Uint8Array([0xef, 0xbb, 0xbf, 0x62]), { stream: true }) +
  d2.decode();
console.log(JSON.stringify([...out2].map((c) => c.codePointAt(0).toString(16))));
