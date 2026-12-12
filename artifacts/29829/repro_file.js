// Issue 29829: Deno.open(path).readable.pipeThrough(new DecompressionStream("deflate"))
const file = await Deno.open(Deno.args[0]);
const stream = file.readable.pipeThrough(new DecompressionStream("deflate"));
try {
  const out = await new Response(stream).bytes();
  console.log("OK decompressed bytes=" + out.length);
} catch (e) {
  console.log("ERROR " + e.name + ": " + e.message);
}
