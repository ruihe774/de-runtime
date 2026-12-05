/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// Geometry interfaces (DOMPoint, DOMRect, DOMQuad, DOMMatrix) and the CSS
// <transform-list> parser used by the matrix constructors.
import { assert, assertEquals } from "./assert.ts";

function close(a, b, eps = 1e-9) {
  const scale = Math.max(1, Math.abs(a), Math.abs(b));
  return Math.abs(a - b) <= eps * scale;
}
function assertClose(actual, expected, msg = "", eps = 1e-9) {
  assert(
    close(actual, expected, eps),
    `${msg ? msg + ": " : ""}expected ${expected}, got ${actual}`,
  );
}
function assertThrows(fn, name, message) {
  let err;
  try {
    fn();
  } catch (e) {
    err = e;
  }
  assert(err, "expected a throw");
  if (name) assertEquals(err.name, name, "error name");
  if (message) {
    assert(
      String(err.message).includes(message),
      `expected message containing ${JSON.stringify(
        message,
      )}, got ${err.message}`,
    );
  }
  return err;
}

// ---------------------------------------------------------------- DOMPoint
{
  const p = new DOMPointReadOnly(1, 2, 3);
  assertEquals([p.x, p.y, p.z, p.w], [1, 2, 3, 1]);
  assertEquals(
    [p instanceof DOMPointReadOnly, p instanceof DOMPoint],
    [true, false],
  );
  assertEquals(JSON.stringify(p), '{"x":1,"y":2,"z":3,"w":1}');
  assertEquals(JSON.stringify(p.toJSON()), '{"x":1,"y":2,"z":3,"w":1}');

  const d = new DOMPointReadOnly();
  assertEquals([d.x, d.y, d.z, d.w], [0, 0, 0, 1]);
  const nan = new DOMPointReadOnly(NaN, Infinity, -Infinity, 0);
  assert(Number.isNaN(nan.x));
  assertEquals([nan.y, nan.z, nan.w], [Infinity, -Infinity, 0]);

  const fp = DOMPointReadOnly.fromPoint({ x: 4, y: 5 });
  assertEquals([fp.x, fp.y, fp.z, fp.w], [4, 5, 0, 1]);
  const fpDefault = DOMPointReadOnly.fromPoint();
  assertEquals(
    [fpDefault.x, fpDefault.y, fpDefault.z, fpDefault.w],
    [0, 0, 0, 1],
  );
  const fromPoint = DOMPointReadOnly.fromPoint(new DOMPoint(7, 8, 9, 10));
  assertEquals(
    [fromPoint.x, fromPoint.y, fromPoint.z, fromPoint.w],
    [7, 8, 9, 10],
  );

  // matrixTransform accepts a DOMMatrixInit dictionary or a matrix object and
  // returns a DOMPoint.
  const mt = new DOMPointReadOnly(1, 2).matrixTransform({ e: 10, f: 20 });
  assertEquals([mt.x, mt.y, mt.z, mt.w], [11, 22, 0, 1]);
  assertEquals(mt instanceof DOMPoint, true);
  const mt2 = new DOMPointReadOnly(1, 2).matrixTransform(
    new DOMMatrix().translate(10, 20),
  );
  assertEquals([mt2.x, mt2.y], [11, 22]);

  const p2 = new DOMPoint(1, 2, 3);
  assertEquals([p2.x, p2.y, p2.z, p2.w], [1, 2, 3, 1]);
  assertEquals(p2 instanceof DOMPointReadOnly, true);
  p2.x = 10;
  p2.y = 20;
  p2.z = 30;
  p2.w = 40;
  assertEquals([p2.x, p2.y, p2.z, p2.w], [10, 20, 30, 40]);
  assertEquals(new DOMPoint().w, 1);

  const pf = DOMPoint.fromPoint({ x: 1, y: 2 });
  assertEquals(pf instanceof DOMPoint, true);
  assertEquals([pf.x, pf.y, pf.z, pf.w], [1, 2, 0, 1]);
  const pmt = new DOMPoint(1, 2).matrixTransform({ e: 1 });
  assertEquals([pmt.x, pmt.y], [2, 2]);
  assertEquals(JSON.stringify(p2.toJSON()), '{"x":10,"y":20,"z":30,"w":40}');
}

// ----------------------------------------------------------------- DOMRect
{
  const r = new DOMRectReadOnly(1, 2, 3, 4);
  assertEquals([r.x, r.y, r.width, r.height], [1, 2, 3, 4]);
  assertEquals([r.top, r.right, r.bottom, r.left], [2, 4, 6, 1]);
  assertEquals(
    JSON.stringify(r.toJSON()),
    '{"x":1,"y":2,"width":3,"height":4,"top":2,"right":4,"bottom":6,"left":1}',
  );

  const neg = new DOMRectReadOnly(10, 10, -5, -7);
  assertEquals([neg.top, neg.right, neg.bottom, neg.left], [3, 10, 10, 5]);

  const nan = new DOMRectReadOnly(NaN, 0, 1, 1);
  assert(Number.isNaN(nan.left) && Number.isNaN(nan.right));
  assertEquals(nan.top, 0);

  const fromRect = DOMRectReadOnly.fromRect({
    x: -1,
    y: -2,
    width: 3,
    height: 4,
  });
  assertEquals(
    [fromRect.x, fromRect.y, fromRect.width, fromRect.height],
    [-1, -2, 3, 4],
  );
  const fromRectDefault = DOMRectReadOnly.fromRect();
  assertEquals([fromRectDefault.x, fromRectDefault.y], [0, 0]);

  const d = new DOMRect(1, 2, 3, 4);
  assertEquals(d instanceof DOMRectReadOnly, true);
  d.x = 5;
  d.y = 6;
  d.width = 7;
  d.height = 8;
  assertEquals([d.x, d.y, d.width, d.height], [5, 6, 7, 8]);
  assertEquals([d.top, d.right, d.bottom, d.left], [6, 12, 14, 5]);
  const dr = DOMRect.fromRect({ x: 1, y: 2, width: 3, height: 4 });
  assertEquals(dr instanceof DOMRect, true);
  assertEquals([dr.x, dr.y, dr.width, dr.height], [1, 2, 3, 4]);

  // The read-only variant has no setters.
  const ro = new DOMRectReadOnly();
  assertEquals(
    Object.getOwnPropertyDescriptor(DOMRectReadOnly.prototype, "x").set,
    undefined,
  );
  assert("set" in Object.getOwnPropertyDescriptor(DOMRect.prototype, "x"));
  assertEquals(ro.width, 0);
}

// ----------------------------------------------------------------- DOMQuad
{
  const p = (x, y) => ({ x, y });
  const q = new DOMQuad(p(1, 2), p(3, 4), p(5, 6), p(7, 8));
  assertEquals([q.p1.x, q.p1.y], [1, 2]);
  assertEquals([q.p2.x, q.p2.y], [3, 4]);
  assertEquals([q.p3.x, q.p3.y], [5, 6]);
  assertEquals([q.p4.x, q.p4.y], [7, 8]);
  assert(q.p1 instanceof DOMPoint);
  const qd = new DOMQuad();
  assertEquals([qd.p1.x, qd.p1.y, qd.p1.z, qd.p1.w], [0, 0, 0, 1]);

  const fr = DOMQuad.fromRect({ x: 1, y: 2, width: 3, height: 4 });
  assertEquals(
    [
      [fr.p1.x, fr.p1.y],
      [fr.p2.x, fr.p2.y],
      [fr.p3.x, fr.p3.y],
      [fr.p4.x, fr.p4.y],
    ],
    [
      [1, 2],
      [4, 2],
      [4, 6],
      [1, 6],
    ],
  );

  const fq = DOMQuad.fromQuad({
    p1: { x: 1 },
    p2: { y: 2 },
    p3: { x: 3 },
    p4: { y: 4 },
  });
  assertEquals([fq.p1.x, fq.p2.y, fq.p3.x, fq.p4.y], [1, 2, 3, 4]);

  const bounds = q.getBounds();
  assertEquals(bounds instanceof DOMRect, true);
  assertEquals([bounds.x, bounds.y, bounds.width, bounds.height], [1, 2, 6, 6]);
  // Points are not necessarily axis-aligned.
  const skew = new DOMQuad(
    { x: 10, y: 0 },
    { x: 0, y: 20 },
    { x: -10, y: 0 },
    {
      x: 0,
      y: -20,
    },
  );
  const b2 = skew.getBounds();
  assertEquals([b2.x, b2.y, b2.width, b2.height], [-10, -20, 20, 40]);

  const json = q.toJSON();
  assertEquals(Object.keys(json), ["p1", "p2", "p3", "p4"]);
  assertEquals(json.p1.x, 1);
  assertEquals(JSON.stringify(json.p4), '{"x":7,"y":8,"z":0,"w":1}');
}

const sixteen = Array.from({ length: 16 }, (_, i) => i + 1);

// --------------------------------------------------- DOMMatrix constructors
{
  const m = new DOMMatrixReadOnly();
  assertEquals([m.a, m.b, m.c, m.d, m.e, m.f], [1, 0, 0, 1, 0, 0]);
  assertEquals([m.m11, m.m12, m.m13, m.m14], [1, 0, 0, 0]);
  assertEquals([m.m21, m.m22, m.m23, m.m24], [0, 1, 0, 0]);
  assertEquals([m.m31, m.m32, m.m33, m.m34], [0, 0, 1, 0]);
  assertEquals([m.m41, m.m42, m.m43, m.m44], [0, 0, 0, 1]);
  assertEquals([m.is2D, m.isIdentity], [true, true]);
  assertEquals(m instanceof DOMMatrixReadOnly, true);
  assertEquals(m instanceof DOMMatrix, false);

  const six = new DOMMatrixReadOnly([1, 2, 3, 4, 5, 6]);
  assertEquals([six.a, six.b, six.c, six.d, six.e, six.f], [1, 2, 3, 4, 5, 6]);
  assertEquals(
    [six.m11, six.m12, six.m21, six.m22, six.m41, six.m42],
    [1, 2, 3, 4, 5, 6],
  );
  assertEquals(
    [six.m13, six.m14, six.m33, six.m44, six.is2D],
    [0, 0, 1, 1, true],
  );

  const f32 = new DOMMatrixReadOnly(new Float32Array([1, 2, 3, 4, 5, 6]));
  assertEquals([f32.a, f32.f], [1, 6]);
  const f64 = new DOMMatrixReadOnly(new Float64Array(sixteen));
  assertEquals([f64.m11, f64.m44, f64.is2D], [1, 16, false]);
  assertEquals([f64.a, f64.b, f64.e, f64.f], [1, 2, 13, 14]);

  // Undefined and empty strings are the identity; `none` too.
  assertEquals(new DOMMatrixReadOnly(undefined).isIdentity, true);
  assertEquals(new DOMMatrixReadOnly("").isIdentity, true);
  assertEquals(new DOMMatrixReadOnly("none").isIdentity, true);

  // A string is parsed as a transform list.
  const tr = new DOMMatrixReadOnly("translate(10px, 20px)");
  assertEquals([tr.e, tr.f, tr.is2D], [10, 20, true]);
  // A matrix instance stringifies to a CSS matrix and parses back.
  const round = new DOMMatrixReadOnly(new DOMMatrix([1, 2, 3, 4, 5, 6]));
  assertEquals(
    [round.a, round.b, round.c, round.d, round.e, round.f],
    [1, 2, 3, 4, 5, 6],
  );

  const m2 = new DOMMatrix([1, 2, 3, 4, 5, 6]);
  assertEquals(m2 instanceof DOMMatrix, true);
  assertEquals([m2.a, m2.f], [1, 6]);
  assertEquals(new DOMMatrix().isIdentity, true);
}

// ------------------------------------------------------ fromMatrix / arrays
{
  const id = DOMMatrixReadOnly.fromMatrix();
  assertEquals([id.isIdentity, id.is2D], [true, true]);

  const two = DOMMatrixReadOnly.fromMatrix({
    a: 2,
    b: 3,
    c: 4,
    d: 5,
    e: 6,
    f: 7,
  });
  assertEquals([two.a, two.b, two.c, two.d, two.e, two.f], [2, 3, 4, 5, 6, 7]);
  assertEquals([two.m11, two.m12, two.m21, two.m22], [2, 3, 4, 5]);
  assertEquals(two.is2D, true);

  const m3 = DOMMatrixReadOnly.fromMatrix({
    m11: 1,
    m12: 2,
    m13: 3,
    m14: 4,
    m21: 5,
    m22: 6,
    m23: 7,
    m24: 8,
    m31: 9,
    m32: 10,
    m33: 11,
    m34: 12,
    m41: 13,
    m42: 14,
    m43: 15,
    m44: 16,
  });
  assertEquals(
    [
      m3.m11,
      m3.m12,
      m3.m13,
      m3.m14,
      m3.m21,
      m3.m22,
      m3.m23,
      m3.m24,
      m3.m31,
      m3.m32,
      m3.m33,
      m3.m34,
      m3.m41,
      m3.m42,
      m3.m43,
      m3.m44,
    ],
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16],
  );
  assertEquals(m3.is2D, false);

  // A 2D-looking 3D matrix can be forced to is2D false.
  const flat3d = DOMMatrixReadOnly.fromMatrix({ is2D: false });
  assertEquals(flat3d.is2D, false);
  assert(flat3d.isIdentity);

  // a/m11 (and friends) must agree when both are given; NaN equals NaN.
  assertEquals(DOMMatrixReadOnly.fromMatrix({ a: 2, m11: 2 }).a, 2);
  assertEquals(DOMMatrixReadOnly.fromMatrix({ a: 2 }).a, 2);
  assertEquals(DOMMatrixReadOnly.fromMatrix({ m11: 3 }).a, 3);
  assert(Number.isNaN(DOMMatrixReadOnly.fromMatrix({ a: NaN, m11: NaN }).a));

  // fromFloat32Array / fromFloat64Array on both classes.
  const fa = DOMMatrixReadOnly.fromFloat32Array(
    new Float32Array([1, 2, 3, 4, 5, 6]),
  );
  assertEquals([fa.a, fa.f, fa.is2D], [1, 6, true]);
  const fb = DOMMatrix.fromFloat64Array(new Float64Array(sixteen));
  assertEquals(fb instanceof DOMMatrix, true);
  assertEquals([fb.m11, fb.m44, fb.is2D], [1, 16, false]);
  const fc = DOMMatrix.fromFloat32Array(new Float32Array([2, 0, 0, 2, 0, 0]));
  assertEquals([fc.a, fc.d], [2, 2]);

  // toFloat32Array / toFloat64Array round-trip the column-major data.
  const src = DOMMatrixReadOnly.fromMatrix({
    m11: 1,
    m12: 2,
    m13: 3,
    m14: 4,
    m21: 5,
    m22: 6,
    m23: 7,
    m24: 8,
    m31: 9,
    m32: 10,
    m33: 11,
    m34: 12,
    m41: 13,
    m42: 14,
    m43: 15,
    m44: 16,
  });
  const arr32 = src.toFloat32Array();
  const arr64 = src.toFloat64Array();
  assertEquals(arr32 instanceof Float32Array, true);
  assertEquals(arr64 instanceof Float64Array, true);
  assertEquals(Array.from(arr64), sixteen);
  assertEquals(Array.from(arr32), sixteen);
}

// -------------------------------------------------- JSON and string output
{
  const json = new DOMMatrixReadOnly([1, 2, 3, 4, 5, 6]).toJSON();
  assertEquals(Object.keys(json).length, 24);
  assertEquals(
    [json.a, json.b, json.c, json.d, json.e, json.f],
    [1, 2, 3, 4, 5, 6],
  );
  assertEquals([json.is2D, json.isIdentity], [true, false]);
  assertEquals(json.m41, 5);

  assertEquals(
    new DOMMatrixReadOnly([1, 2, 3, 4, 5, 6]).toString(),
    "matrix(1, 2, 3, 4, 5, 6)",
  );
  assertEquals(String(new DOMMatrix()), "matrix(1, 0, 0, 1, 0, 0)");
  const m3 = DOMMatrixReadOnly.fromMatrix({ m13: 1, m44: 2 });
  assertEquals(
    m3.toString(),
    "matrix3d(1, 0, 1, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 2)",
  );
}

// ------------------------------------------- non-mutating matrix transforms
{
  const id = new DOMMatrixReadOnly();
  const t = id.translate(10, 20);
  assertEquals([t.e, t.f, t.is2D], [10, 20, true]);
  assertEquals([id.e, id.f], [0, 0]); // the source is untouched
  assertEquals(t instanceof DOMMatrix, true);
  assertEquals(new DOMMatrixReadOnly().translate(5, 6, 7).is2D, false);

  const s = id.scale(2);
  assertEquals([s.a, s.b, s.c, s.d], [2, 0, 0, 2]);
  assertEquals(new DOMMatrixReadOnly().scale(2, 3).d, 3);
  assertEquals(new DOMMatrixReadOnly().scale().isIdentity, true);
  assertEquals(new DOMMatrixReadOnly().scale(2, 3, 4).is2D, false);
  const so = new DOMMatrixReadOnly().scale(2, 3, 4, 5, 6, 7);
  assertClose(so.m41, -5);
  assertClose(so.m42, -12);
  assertClose(so.m43, -21);
  assertEquals(so.is2D, false);
  const so2d = new DOMMatrixReadOnly().scale(2, 3, 1, 5, 6, 0);
  assertClose(so2d.m41, -5);
  assertEquals(so2d.is2D, true);

  const sn = id.scaleNonUniform(2, 3);
  assertEquals([sn.a, sn.d], [2, 3]);
  assertEquals(new DOMMatrixReadOnly().scaleNonUniform().isIdentity, true);

  const s3 = id.scale3d(2);
  assertEquals([s3.m11, s3.m22, s3.m33], [2, 2, 2]);
  assertEquals(s3.is2D, false);
  const s3o = id.scale3d(2, 1, 2, 3);
  assertClose(s3o.m41, -1);
  assertClose(s3o.m42, -2);
  assertClose(s3o.m43, -3);
  assertEquals(s3o.is2D, false);

  const r = id.rotate(90);
  assertClose(r.a, 0);
  assertClose(r.b, 1);
  assertClose(r.c, -1);
  assertClose(r.d, 0);
  assertEquals(r.is2D, true);
  const r3 = id.rotate(10, 20, 30);
  assertEquals(r3.is2D, false);
  const rz = id.rotate(0, 0, 30);
  assertEquals(rz.is2D, true);

  assertEquals(id.rotateFromVector(0, 0).isIdentity, true);
  const rv = id.rotateFromVector(1, 1);
  assertClose(rv.a, Math.SQRT1_2);
  assertClose(rv.b, Math.SQRT1_2);

  const ra = id.rotateAxisAngle(0, 0, 1, 90);
  assertEquals(ra.is2D, true);
  assertClose(ra.a, 0);
  const ra3 = id.rotateAxisAngle(1, 0, 0, 90);
  assertEquals(ra3.is2D, false);
  assertEquals(id.rotateAxisAngle(0, 0, 0, 90).isIdentity, true);

  assertEquals(id.skewX(45).b, 0);
  assertEquals(id.skewY(45).c, 0);
  assertClose(new DOMMatrixReadOnly().skewX(45).c, 1);
  assertClose(new DOMMatrixReadOnly().skewY(45).b, 1);

  // multiply accepts a matrix object or a dictionary.
  const a = new DOMMatrixReadOnly().translate(10, 20);
  const b = new DOMMatrixReadOnly().scale(2);
  const ab = a.multiply(b);
  assertEquals([ab.a, ab.d, ab.e, ab.f], [2, 2, 10, 20]);
  const ad = a.multiply({ a: 2, d: 2 });
  assertEquals([ad.a, ad.e], [2, 10]);
  assertEquals(ab instanceof DOMMatrix, true);
  assertEquals(new DOMMatrix().multiply(new DOMMatrix()).isIdentity, true);
  assertThrows(
    () => a.multiply({ a: 1, m11: 2 }),
    "TypeError",
    "Inconsistent 2d matrix value",
  );
  assertEquals(new DOMMatrix().multiply({}).isIdentity, true);

  const fx = id.translate(10, 0).flipX();
  assertEquals([fx.a, fx.e], [-1, 10]);
  const fy = id.translate(0, 10).flipY();
  assertEquals([fy.d, fy.f], [-1, 10]);

  const inv = new DOMMatrixReadOnly().translate(10, 20).inverse();
  assertEquals([inv.a, inv.d], [1, 1]);
  assertEquals([inv.e, inv.f], [-10, -20]);
  assertEquals(inv.is2D, true);

  const singular = new DOMMatrixReadOnly().scale(0).inverse();
  assertEquals([singular.is2D, singular.isIdentity], [false, false]);
  assert(Number.isNaN(singular.a));

  const inv3 = DOMMatrixReadOnly.fromMatrix({
    m11: 2,
    m13: 1,
    m44: 1,
  }).inverse();
  assertClose(inv3.m11, 0.5);
  assertEquals(inv3.is2D, false);

  const sing3 = DOMMatrixReadOnly.fromMatrix({
    m11: 1,
    m13: 1,
    m44: 0,
  }).inverse();
  assert(Number.isNaN(sing3.a));

  // A matrix with an infinite entry inverts to all-NaN.
  const inf = DOMMatrixReadOnly.fromMatrix({ m13: Infinity });
  const infInv = inf.inverse();
  assert(Number.isNaN(infInv.m11));
  assertEquals(infInv.is2D, false);

  const tp = new DOMMatrixReadOnly().translate(10, 20).transformPoint({
    x: 1,
    y: 2,
  });
  assertEquals([tp.x, tp.y, tp.z, tp.w], [11, 22, 0, 1]);
  assertEquals(tp instanceof DOMPoint, true);
  const tp2 = new DOMMatrixReadOnly()
    .scale(2)
    .transformPoint(new DOMPointReadOnly(3, 4));
  assertEquals([tp2.x, tp2.y], [6, 8]);
}

// ---------------------------------------------- mutating DOMMatrix methods
{
  const m = new DOMMatrix([1, 0, 0, 1, 0, 0]);
  assertEquals(m.translateSelf(10, 20), m);
  assertEquals([m.e, m.f], [10, 20]);
  m.translateSelf(1, 2, 3);
  assertEquals(m.is2D, false);

  const s = new DOMMatrix([1, 0, 0, 1, 0, 0]);
  s.scaleSelf(2);
  assertEquals([s.a, s.d], [2, 2]);
  const so = new DOMMatrix([1, 0, 0, 1, 0, 0]);
  so.scaleSelf(2, 3, 4, 5, 6, 0);
  assertClose(so.m41, -5);
  assertEquals(so.is2D, false);

  const s3 = new DOMMatrix([1, 0, 0, 1, 0, 0]);
  s3.scale3dSelf(2);
  assertEquals([s3.m11, s3.m22, s3.m33], [2, 2, 2]);
  const s3o = new DOMMatrix([1, 0, 0, 1, 0, 0]);
  s3o.scale3dSelf(2, 1, 2, 3);
  assertClose(s3o.m41, -1);
  assertEquals(s3o.is2D, false);

  const r = new DOMMatrix([1, 0, 0, 1, 0, 0]);
  r.rotateSelf(90);
  assertClose(r.a, 0);
  assertClose(r.b, 1);
  assertEquals(r.is2D, true);
  r.rotateSelf(10, 20, 30);
  assertEquals(r.is2D, false);

  const rv = new DOMMatrix([1, 0, 0, 1, 0, 0]);
  rv.rotateFromVectorSelf(1, 1);
  assertClose(rv.a, Math.SQRT1_2);

  const ra = new DOMMatrix([1, 0, 0, 1, 0, 0]);
  ra.rotateAxisAngleSelf(0, 0, 1, 90);
  assertClose(ra.b, 1);
  const ra3 = new DOMMatrix([1, 0, 0, 1, 0, 0]);
  ra3.rotateAxisAngleSelf(1, 0, 0, 90);
  assertEquals(ra3.is2D, false);

  const sk = new DOMMatrix([1, 0, 0, 1, 0, 0]);
  sk.skewXSelf(45);
  assertClose(sk.c, 1);
  sk.skewYSelf(45);
  assertClose(sk.b, 1);

  // multiplySelf with another matrix, with itself, and with a dictionary.
  const mul = new DOMMatrix([2, 0, 0, 2, 0, 0]);
  assertEquals(mul.multiplySelf(new DOMMatrix().translate(5, 5)), mul);
  assertEquals([mul.e, mul.f], [10, 10]);
  const selfMul = new DOMMatrix([1, 0, 0, 1, 2, 3]);
  selfMul.multiplySelf(selfMul);
  assertEquals([selfMul.a, selfMul.e], [1, 4]);
  const dictMul = new DOMMatrix([1, 0, 0, 1, 0, 0]);
  dictMul.multiplySelf({ a: 2, d: 2 });
  assertEquals([dictMul.a, dictMul.d], [2, 2]);

  const pre = new DOMMatrix([2, 0, 0, 2, 0, 0]);
  pre.preMultiplySelf(new DOMMatrix().translate(5, 5));
  assertEquals([pre.e, pre.f], [5, 5]);
  const preSelf = new DOMMatrix([1, 0, 0, 1, 2, 3]);
  preSelf.preMultiplySelf(preSelf);
  assertEquals([preSelf.a, preSelf.e], [1, 4]);
  const preDict = new DOMMatrix([1, 0, 0, 1, 0, 0]);
  preDict.preMultiplySelf({ a: 2, d: 2 });
  assertEquals([preDict.a, preDict.d], [2, 2]);

  const inv = new DOMMatrix().translate(10, 20);
  assertEquals(inv.invertSelf(), inv);
  assertEquals([inv.e, inv.f], [-10, -20]);

  // setMatrixValue replaces the matrix and returns `this`.
  if (Object.hasOwn(DOMMatrix.prototype, "setMatrixValue")) {
    const set = new DOMMatrix([2, 0, 0, 2, 0, 0]);
    assertEquals(set.setMatrixValue("translate(5px)"), set);
    assertEquals([set.a, set.d, set.e, set.is2D], [1, 1, 5, true]);
    set.setMatrixValue("translateZ(5px)");
    assertEquals([set.m43, set.is2D], [5, false]);
    // An empty string (or "none") resets to the identity.
    set.setMatrixValue("");
    assertEquals([set.isIdentity, set.is2D], [true, true]);
    set.setMatrixValue("none");
    assertEquals(set.isIdentity, true);
  }
}

// ------------------------------------------------------------ property sets
{
  const m = new DOMMatrix();
  m.a = 2;
  m.b = 3;
  m.c = 4;
  m.d = 5;
  m.e = 6;
  m.f = 7;
  assertEquals([m.a, m.b, m.c, m.d, m.e, m.f], [2, 3, 4, 5, 6, 7]);
  assertEquals(m.is2D, true);

  for (const prop of ["m11", "m12", "m21", "m22", "m41", "m42"]) {
    const x = new DOMMatrix();
    x[prop] = 9;
    assertEquals(x[prop], 9, prop);
    assertEquals(x.is2D, true, `${prop} keeps is2D`);
  }
  for (const prop of ["m13", "m14", "m23", "m24", "m31", "m32", "m34", "m43"]) {
    const x = new DOMMatrix();
    x[prop] = 1;
    assertEquals(x.is2D, false, `${prop} clears is2D`);
  }
  const m33 = new DOMMatrix();
  m33.m33 = 2;
  assertEquals(m33.is2D, false);
  const m33one = new DOMMatrix();
  m33one.m33 = 1;
  assertEquals(m33one.is2D, true);
  const m44 = new DOMMatrix();
  m44.m44 = 2;
  assertEquals(m44.is2D, false);
  const m44one = new DOMMatrix();
  m44one.m44 = 1;
  assertEquals(m44one.is2D, true);

  // Setting the 3D slots updates the getters too.
  const m3 = new DOMMatrix();
  m3.m13 = 5;
  m3.m14 = 6;
  m3.m23 = 7;
  m3.m24 = 8;
  m3.m31 = 9;
  m3.m32 = 10;
  m3.m34 = 12;
  m3.m43 = 15;
  assertEquals(
    [m3.m13, m3.m14, m3.m23, m3.m24, m3.m31, m3.m32, m3.m34, m3.m43],
    [5, 6, 7, 8, 9, 10, 12, 15],
  );
  assertEquals([m3.isIdentity, m3.is2D], [false, false]);

  // A fresh matrix is not identity after changing a 2D slot.
  const ni = new DOMMatrix();
  assertEquals(ni.isIdentity, true);
  ni.e = 1;
  assertEquals(ni.isIdentity, false);

  // NaN propagates through conversion.
  const nan = new DOMMatrix();
  nan.m11 = "not a number";
  assert(Number.isNaN(nan.m11));
}

// ------------------------------------------------ CSS <transform-list> data
{
  const e = (css) => new DOMMatrixReadOnly(css).e;
  assertEquals(e("translateX(5px)"), 5);
  assertEquals(new DOMMatrixReadOnly("translateY(5px)").f, 5);
  assertEquals(new DOMMatrixReadOnly("translateZ(5px)").m43, 5);
  assertEquals(new DOMMatrixReadOnly("translateZ(5px)").is2D, false);
  const t3 = new DOMMatrixReadOnly("translate3d(1px, 2px, 3px)");
  assertEquals([t3.e, t3.f, t3.m43], [1, 2, 3]);
  assertEquals(t3.is2D, false);

  assertEquals(new DOMMatrixReadOnly("scaleX(2)").a, 2);
  assertEquals(new DOMMatrixReadOnly("scaleY(3)").d, 3);
  assertEquals(new DOMMatrixReadOnly("scaleZ(2)").m33, 2);
  assertEquals(new DOMMatrixReadOnly("scaleZ(2)").is2D, false);
  const s3 = new DOMMatrixReadOnly("scale3d(2, 3, 4)");
  assertEquals([s3.m11, s3.m22, s3.m33], [2, 3, 4]);
  assertEquals(s3.is2D, false);
  assertEquals(new DOMMatrixReadOnly("scale(2, 3)").d, 3);
  assertEquals(new DOMMatrixReadOnly("scale(2, 3)").is2D, true);

  const rz = new DOMMatrixReadOnly("rotateZ(90deg)");
  assertClose(rz.a, 0);
  assertEquals(rz.is2D, false);
  assertEquals(new DOMMatrixReadOnly("rotateX(10deg)").is2D, false);
  assertEquals(new DOMMatrixReadOnly("rotateY(10deg)").is2D, false);
  assertEquals(new DOMMatrixReadOnly("rotate3d(1, 1, 1, 45deg)").is2D, false);

  assertClose(new DOMMatrixReadOnly("skewX(45deg)").c, 1);
  assertClose(new DOMMatrixReadOnly("skewY(45deg)").b, 1);
  assertEquals(new DOMMatrixReadOnly("skew(10deg)").d, 1);
  assertClose(
    new DOMMatrixReadOnly("skew(10deg, 20deg)").c,
    Math.tan((10 * Math.PI) / 180),
  );
  assertClose(
    new DOMMatrixReadOnly("skew(10deg, 20deg)").b,
    Math.tan((20 * Math.PI) / 180),
  );

  const p = new DOMMatrixReadOnly("perspective(100px)");
  assertClose(p.m34, -0.01);
  assertEquals(p.is2D, false);
  const pn = new DOMMatrixReadOnly("perspective(none)");
  assertEquals([pn.m34, pn.is2D], [0, false]);
  // A zero perspective length is a no-op but still leaves 3D mode.
  const pz = new DOMMatrixReadOnly("perspective(0px)");
  assertEquals([pz.m34, pz.is2D], [0, false]);

  assertEquals([new DOMMatrixReadOnly("matrix(1, 2, 3, 4, 5, 6)").e], [5]);
  const m3d = new DOMMatrixReadOnly(
    "matrix3d(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16)",
  );
  assertEquals(m3d.is2D, false);
  assertEquals([m3d.m41, m3d.m44], [13, 16]);

  // All absolute length units convert to px.
  assertEquals(e("translate(1cm)"), 96 / 2.54);
  assertClose(e("translate(1mm)"), 96 / 25.4);
  assertClose(e("translate(1q)"), 96 / 101.6);
  assertEquals(e("translate(1in)"), 96);
  assertEquals(e("translate(1pc)"), 16);
  assertClose(e("translate(1pt)"), 4 / 3);

  // All angle units convert to degrees/radians.
  assertClose(new DOMMatrixReadOnly("rotate(1rad)").a, Math.cos(1));
  assertClose(new DOMMatrixReadOnly("rotate(100grad)").a, 0, "", 1e-9);
  assertClose(new DOMMatrixReadOnly("rotate(0.25turn)").a, 0, "", 1e-9);

  // `0` is accepted as a unitless length and angle.
  assertEquals(e("translate(0)"), 0);
  assertEquals(new DOMMatrixReadOnly("rotate(0)").isIdentity, true);

  // calc()/min()/max()/clamp() are resolved at parse time.
  assertEquals(e("translate(calc(1px + 2px))"), 3);
  assertEquals(e("translate(min(1px, 2px))"), 1);
  assertEquals(e("translate(max(1px, 2px))"), 2);
  assertEquals(e("translate(clamp(1px, 2px, 3px))"), 2);
  assertEquals(
    new DOMMatrixReadOnly("rotate(calc(1deg + 2deg))").a,
    new DOMMatrixReadOnly("rotate(3deg)").a,
  );
  assertEquals(new DOMMatrixReadOnly("scale(calc(1 + 1))").a, 2);

  // Arithmetic and multi-argument forms in calc().
  assertEquals(e("translate(calc(1px * 2))"), 2);
  assertEquals(e("translate(calc(4px / 2))"), 2);
  assertEquals(e("translate(calc(2px + 3px - 1px))"), 4);
  assertEquals(e("translate(calc(min(1px, 2px, 3px)))"), 1);
  assertEquals(e("translate(calc(max(1px, 2px, 3px)))"), 3);
  assertEquals(e("translate(calc(clamp(none, 2px, 3px)))"), 2);
  assertEquals(e("translate(calc(clamp(1px, 5px, 3px)))"), 3);
  assertEquals(e("translate(calc(clamp(1px, 2px, none)))"), 2);
  assertEquals(e("translate(calc(round(2.4px, 1px)))"), 2);
  assertEquals(e("translate(calc(round(up, 2.4px, 1px)))"), 3);
  assertEquals(e("translate(calc(round(down, 2.4px, 1px)))"), 2);
  assertEquals(e("translate(calc(round(to-zero, 2.4px, 1px)))"), 2);
  assertEquals(e("translate(calc(mod(5px, 3px)))"), 2);
  assertEquals(e("translate(calc(rem(5px, 3px)))"), 2);
  assertEquals(e("translate(calc(abs(-2px)))"), 2);
  assertEquals(e("translate(calc(sign(-3px) * 2px))"), -2);

  // Numeric functions; asin/acos/atan/atan2 yield angles.
  assertEquals(new DOMMatrixReadOnly("scale(calc(sin(1)))").a, Math.sin(1));
  assertEquals(new DOMMatrixReadOnly("scale(calc(cos(1)))").a, Math.cos(1));
  assertEquals(
    new DOMMatrixReadOnly("scale(calc(tan(1deg)))").a,
    Math.tan(Math.PI / 180),
  );
  assertClose(
    new DOMMatrixReadOnly("rotate(calc(asin(0.5)))").a,
    Math.cos(Math.PI / 6),
  );
  assertClose(
    new DOMMatrixReadOnly("rotate(calc(acos(0.5)))").a,
    Math.cos(Math.PI / 3),
  );
  assertClose(
    new DOMMatrixReadOnly("rotate(calc(atan(1)))").a,
    Math.cos(Math.PI / 4),
  );
  assertClose(
    new DOMMatrixReadOnly("rotate(calc(atan2(1, 2)))").a,
    Math.cos(Math.atan2(1, 2)),
  );
  assert(Number.isNaN(new DOMMatrixReadOnly("rotate(calc(asin(2)))").a));
  assertEquals(new DOMMatrixReadOnly("scale(calc(pow(2, 3)))").a, 8);
  assertEquals(new DOMMatrixReadOnly("scale(calc(sqrt(4)))").a, 2);
  assertEquals(new DOMMatrixReadOnly("scale(calc(hypot(3, 4)))").a, 5);
  assertEquals(new DOMMatrixReadOnly("scale(calc(log(8, 2)))").a, 3);
  assertClose(new DOMMatrixReadOnly("scale(calc(exp(1)))").a, Math.E);
  assertEquals(new DOMMatrixReadOnly("scale(calc(abs(-2)))").a, 2);
  assertEquals(new DOMMatrixReadOnly("scale(calc(sign(-3)))").a, -1);
  // Percentages are accepted as numbers for scale().
  assertEquals(new DOMMatrixReadOnly("scale(50%)").a, 0.5);
  assertEquals(new DOMMatrixReadOnly("scale(calc(1 / 0))").a, Infinity);

  // Multiple transforms compose left to right.
  const multi = new DOMMatrixReadOnly("translate(10px) rotate(90deg)");
  assertClose(multi.e, 10);
  assertClose(multi.a, 0);

  // A transform list that ends in a 3D function stays 3D.
  assertEquals(
    new DOMMatrixReadOnly(
      "translate(1px) translateX(2px) translateY(3px) translateZ(4px) " +
        "translate3d(1px, 2px, 3px) scale(2) scale(3, 4) scaleX(2) scaleY(3) " +
        "scaleZ(2) scale3d(1, 2, 3) rotate(1deg) rotateX(1deg) rotateY(1deg) " +
        "rotateZ(1deg) rotate3d(1, 1, 1, 45deg) skew(1deg) skew(1deg, 2deg) " +
        "skewX(1deg) skewY(1deg) perspective(10px) matrix(1, 0, 0, 1, 0, 0) " +
        "matrix3d(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)",
    ).is2D,
    false,
  );
}

// -------------------------------------------------------- error conditions
{
  const seqError = "6 elements for a 2D matrix or 16 elements for a 3D matrix";
  assertThrows(
    () => new DOMMatrixReadOnly([1, 2, 3, 4, 5]),
    "TypeError",
    seqError,
  );
  assertThrows(
    () => new DOMMatrixReadOnly([1, 2, 3, 4, 5, 6, 7]),
    "TypeError",
    seqError,
  );
  assertThrows(
    () => new DOMMatrixReadOnly(new Float32Array(15)),
    "TypeError",
    seqError,
  );
  assertThrows(
    () => DOMMatrixReadOnly.fromFloat64Array(new Float64Array(7)),
    "TypeError",
    seqError,
  );
  assertThrows(
    () => DOMMatrix.fromFloat32Array(new Float32Array(5)),
    "TypeError",
    seqError,
  );

  // fromFloat*Array requires a typed array, not a plain JS array.
  assertThrows(
    () => DOMMatrixReadOnly.fromFloat32Array([1, 2, 3, 4, 5, 6]),
    "TypeError",
    "typed ArrayBufferView",
  );

  // Elements that cannot convert to a number report the sequence index.
  assertThrows(
    () => new DOMMatrixReadOnly([Symbol()]),
    "TypeError",
    "can not be converted to a float",
  );
  assertThrows(
    () =>
      new DOMMatrixReadOnly([
        {
          valueOf() {
            throw new RangeError("v");
          },
        },
      ]),
    "TypeError",
    "can not be converted to a float",
  );

  // Dictionaries with bad fields report the argument path.
  assertThrows(
    () => new DOMMatrix().multiply({ a: Symbol() }),
    "TypeError",
    "can not be converted to a float",
  );
  assertThrows(
    () => new DOMMatrix().multiplySelf({ a: Symbol() }),
    "TypeError",
    "can not be converted to a float",
  );
  assertThrows(
    () => new DOMMatrix().preMultiplySelf({ a: Symbol() }),
    "TypeError",
    "can not be converted to a float",
  );
  assertThrows(
    () => new DOMMatrix().transformPoint({ x: Symbol() }),
    "TypeError",
    "can not be converted to a float",
  );
  if (Object.hasOwn(DOMMatrix.prototype, "setMatrixValue")) {
    assertThrows(
      () => new DOMMatrix().setMatrixValue(Symbol()),
      "TypeError",
      "can not be converted to a string",
    );
  }

  // Inconsistent 2D/3D fields.
  assertThrows(
    () => DOMMatrixReadOnly.fromMatrix({ a: 1, m11: 2 }),
    "TypeError",
    "Inconsistent 2d matrix value",
  );
  assertThrows(
    () => DOMMatrixReadOnly.fromMatrix({ is2D: true, m13: 1 }),
    "TypeError",
    "Inconsistent 2d matrix value",
  );
  // Both checks apply to every fixup pair.
  for (const pair of [
    ["b", "m12"],
    ["c", "m21"],
    ["d", "m22"],
    ["e", "m41"],
    ["f", "m42"],
  ]) {
    assertThrows(
      () => DOMMatrixReadOnly.fromMatrix({ [pair[0]]: 1, [pair[1]]: 2 }),
      "TypeError",
      "Inconsistent 2d matrix value",
    );
  }

  // CSS parse errors carry the cssparser reason.
  assertThrows(
    () => new DOMMatrixReadOnly("bogus"),
    "SyntaxError",
    "unexpected token",
  );
  assertThrows(
    () => new DOMMatrixReadOnly("translate(50%)"),
    "SyntaxError",
    "unexpected numeric type",
  );
  assertThrows(
    () => new DOMMatrixReadOnly("translate(1em)"),
    "SyntaxError",
    "relative <length>",
  );
  assertThrows(
    () => new DOMMatrixReadOnly("translate(calc(1px + 1s))"),
    "SyntaxError",
    "different numeric types",
  );
  assertThrows(
    () => new DOMMatrixReadOnly("translate(calc(1% + 1px))"),
    "SyntaxError",
    "<length-percentage> calculations",
  );
  assertThrows(
    () => new DOMMatrixReadOnly("foo(1)"),
    "SyntaxError",
    "invalid function: foo",
  );
  assertThrows(
    () => new DOMMatrixReadOnly("translate(calc())"),
    "SyntaxError",
    "unexpected end of input",
  );
  assertThrows(
    () => new DOMMatrixReadOnly("scale(1px)"),
    "SyntaxError",
    "unexpected numeric type",
  );
  assertThrows(
    () => new DOMMatrixReadOnly("rotate(1px)"),
    "SyntaxError",
    "unexpected numeric type",
  );
  assertThrows(
    () => new DOMMatrixReadOnly("translate(calc(1px * 1px))"),
    "SyntaxError",
    "dimension of the calculation result is incorrect",
  );
  assertThrows(
    () => new DOMMatrixReadOnly("translate(calc(1px + 1em))"),
    "SyntaxError",
    "relative <length>",
  );
  assertThrows(
    () => new DOMMatrixReadOnly("translate(foo(1px))"),
    "SyntaxError",
    "invalid function: foo",
  );
  assertThrows(
    () => new DOMMatrixReadOnly("translate(calc(round(bogus, 1px, 1px)))"),
    "SyntaxError",
    "unexpected token",
  );
  assertThrows(
    () => new DOMMatrixReadOnly("translate(calc(min(1px, 2)))"),
    "SyntaxError",
    "unexpected numeric type",
  );
  assertThrows(
    () => new DOMMatrixReadOnly("translate(calc(1px + 2))"),
    "SyntaxError",
    "different numeric types",
  );

  // Op-level illegal invocations.
  const toString = Object.getOwnPropertyDescriptor(
    DOMMatrixReadOnly.prototype,
    "toString",
  ).value;
  assertThrows(() => toString.call({}), "TypeError", "Illegal invocation");
  assertThrows(
    () => toString.call(new DOMPoint()),
    "TypeError",
    "Illegal invocation",
  );

  // Non-finite matrices cannot be serialized.
  for (const value of [NaN, Infinity, -Infinity]) {
    const bad = DOMMatrixReadOnly.fromMatrix({ m11: value });
    const err = assertThrows(
      () => bad.toString(),
      "InvalidStateError",
      "Cannot be serialized with NaN or Infinity values",
    );
    assertEquals(err.constructor.name, "DOMException");
  }

  // setMatrixValue requires its argument and parses a transform list.
  if (Object.hasOwn(DOMMatrix.prototype, "setMatrixValue")) {
    const setMatrixValue = Object.getOwnPropertyDescriptor(
      DOMMatrix.prototype,
      "setMatrixValue",
    ).value;
    assertThrows(
      () => new DOMMatrix().setMatrixValue(),
      "TypeError",
      "1 argument required",
    );
    assertThrows(
      () => setMatrixValue.call({}, ""),
      "TypeError",
      "Illegal invocation",
    );
    assertThrows(
      () => new DOMMatrix().setMatrixValue("bad"),
      "SyntaxError",
      "unexpected token",
    );
  }
}

// ----------------------------------------------------- workers: no CSS parse
{
  const worker = new Worker(
    "data:text/javascript," +
      encodeURIComponent(`
        const out = {};
        out.cssEnabled = Object.hasOwn(DOMMatrixReadOnly.prototype, "toString");
        out.hasSetMatrixValue = Object.hasOwn(DOMMatrix.prototype, "setMatrixValue");
        try {
          new DOMMatrix("translate(10px)");
          out.error = "none";
        } catch (e) {
          out.error = e.name + ": " + e.message;
        }
        out.identity = new DOMMatrix().isIdentity;
        out.point = new DOMPoint(1, 2).matrixTransform({ e: 1 }).x;
        postMessage(out);
      `),
    { type: "module" },
  );
  const result = await new Promise(
    (resolve) => (worker.onmessage = (e) => resolve(e.data)),
  );
  assertEquals(result.cssEnabled, false);
  assertEquals(result.hasSetMatrixValue, false);
  assertEquals(
    result.error,
    "TypeError: Cannot parse CSS <transform-list> on Workers",
  );
  assertEquals(result.identity, true);
  assertEquals(result.point, 2);
  worker.terminate();
}

console.log("ok");
