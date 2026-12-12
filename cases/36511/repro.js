// Issue 36511: privateCustomInspect's `evaluate: ObjectPrototypeIsPrototypeOf(XPrototype, this)`
// is true for a subclass prototype, so inspection reads uninitialized private
// or native state and throws.

function check(label, fn) {
  try {
    const value = fn();
    console.log(`${label}: OK ${Deno.inspect(value)}`);
  } catch (e) {
    console.log(`${label}: THREW ${e.name}: ${e.message}`);
  }
}

// Exact lines from the issue body.
class MySignal extends AbortSignal {}
check("getProto(AbortSignal.abort())", () => Object.getPrototypeOf(AbortSignal.abort()));
check("Blob.prototype", () => Blob.prototype);
class MyImageData extends ImageData {}
check("MyImageData.prototype", () => MyImageData.prototype);

// Other classes named by the issue.
class MyRect extends DOMRect {}
check("MyRect.prototype", () => MyRect.prototype);
class MyQuad extends DOMQuad {}
check("MyQuad.prototype", () => MyQuad.prototype);
class MyCompressionStream extends CompressionStream {}
check("MyCompressionStream.prototype", () => MyCompressionStream.prototype);

// Controls: constructed instances inspect fine.
check("AbortSignal.abort()", () => AbortSignal.abort());
class MyBlob extends Blob {}
check("new MyBlob([])", () => new MyBlob([]));
check("new ImageData(1,1)", () => new ImageData(1, 1));
check("new DOMRect(1,2,3,4)", () => new DOMRect(1, 2, 3, 4));
check("new CompressionStream('gzip')", () => new CompressionStream("gzip"));
