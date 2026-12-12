// Issue 29829 as reported (uncaught): pipe a deflate file into DecompressionStream.
const file = await Deno.open(Deno.args[0]);
const stream = file.readable.pipeThrough(new DecompressionStream("deflate"));
await new Response(stream).bytes();
