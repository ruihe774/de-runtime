// Issue 17386: Response.body should be a readable byte stream for static bodies.
function probe(label, stream) {
  try {
    const reader = stream.getReader({ mode: "byob" });
    console.log(label + ": BYOB reader OK");
    reader.releaseLock();
  } catch (e) {
    console.log(label + ": BYOB reader FAILED: " + e.name + ": " + e.message);
  }
}
probe("Response(new Uint8Array)", new Response(new Uint8Array([1, 2, 3])).body);
probe("Response('foo')", new Response("foo").body);
probe("Response('foo').clone", new Response("foo").clone().body);
probe("Blob([]).stream()", new Blob([]).stream());
probe("Blob(['foo']).stream()", new Blob(["foo"]).stream());
