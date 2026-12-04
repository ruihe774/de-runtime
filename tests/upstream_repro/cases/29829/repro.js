// Issue 29829: DecompressionStream("deflate") on valid zlib data.
const path = Deno.args[0];
const bytes = await Deno.readFile(path);
try {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate"));
  const out = await new Response(stream).bytes();
  console.log("OK decompressed bytes=" + out.length);
} catch (e) {
  console.log("ERROR " + e.name + ": " + e.message);
  console.log((e.stack || "").split("\n").slice(0, 4).join("\n"));
}
