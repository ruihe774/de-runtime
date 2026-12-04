// Issue 37063, no-server part: a tiny file read through Deno.FsFile.readable
// returns a view over a 64 KiB backing buffer.
const file = await Deno.open(Deno.args[0]);
const { value } = await file.readable.getReader().read();
console.log(JSON.stringify({
  valueByteLength: value.byteLength,
  backingByteLength: value.buffer.byteLength,
}));
file.close();
