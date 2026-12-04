/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// Constructors of cppgc-backed classes throw a TypeError when called without
// `new` instead of wrapping the global object (denoland/deno#33663).
import { assert, assertEquals } from "./assert.ts";

const classes = {
  DOMPoint,
  DOMPointReadOnly,
  DOMRect,
  DOMRectReadOnly,
  DOMMatrix,
  DOMMatrixReadOnly,
  DOMQuad,
  ImageData,
};
for (const [name, ctor] of Object.entries(classes)) {
  let error;
  try {
    ctor();
  } catch (e) {
    error = e;
  }
  assert(error instanceof TypeError, `${name}() should throw a TypeError`);
}

// A receiver that is not a real object must not reach the wrapping code.
let proxyError;
try {
  DOMPoint.call(new Proxy({}, {}));
} catch (e) {
  proxyError = e;
}
assert(proxyError instanceof TypeError, "DOMPoint.call(proxy) should throw");

// The failed calls did not turn the global object into a DOMPointReadOnly.
let nullThis;
try {
  DOMPointReadOnly.prototype.toJSON.call(null);
} catch (e) {
  nullThis = e;
}
assert(nullThis instanceof TypeError, "toJSON.call(null) should throw");

// Construct calls still work: new, subclassing (super() is a construct call)
// and Reflect.construct.
assertEquals(new DOMPoint(1, 2, 3, 4).toJSON(), { x: 1, y: 2, z: 3, w: 4 });
class Point extends DOMPoint {}
assert(new Point(5) instanceof Point, "subclass instance");
assertEquals(new Point(5).x, 5);
assertEquals(Reflect.construct(DOMRect, [1, 2, 3, 4]).width, 3);

console.log("ok");
