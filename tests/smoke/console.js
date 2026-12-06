/* eslint-disable no-console, no-unused-vars, no-control-regex, no-inner-declarations -- exercises console/inspect formatting: unused params, control characters and block-level functions are the inputs under test; console output is the checked output */
// console/inspect formatting: Deno.inspect on primitives, collections, special
// objects, options, custom-inspect protocols, and error/stack formatting.
import { assert, assertEquals } from "./assert.ts";

const inspect = (value, options) => Deno.inspect(value, options);
const stripColors = (s) => s.replace(/\x1b\[[0-9;]*m/g, "");
const firstLine = (s) => s.split("\n")[0];
function includes(s, part, label) {
  assert(
    s.includes(part),
    `${label ? label + ": " : ""}expected ${JSON.stringify(s)} to contain ${JSON.stringify(
      part,
    )}`,
  );
}

// ------------------------------------------------------------- primitives
{
  const cases = [
    [1, "1"],
    [-0, "-0"],
    [1.5, "1.5"],
    [1e21, "1e+21"],
    [1e-7, "1e-7"],
    [NaN, "NaN"],
    [Infinity, "Infinity"],
    [-Infinity, "-Infinity"],
    [1n, "1n"],
    [true, "true"],
    [false, "false"],
    [null, "null"],
    [undefined, "undefined"],
    ["hi", '"hi"'],
    ['a\nb\t"q"\'', '`a\\nb\\t"q"\'`'],
    ["a\u0001b", '"a\\x01b"'],
    ["a\u0000b", '"a\\x00b"'],
    ["a\rb", '"a\\rb"'],
    ["a\u000bb", '"a\\vb"'],
    ["a\fb", '"a\\fb"'],
    ["a\\b", '"a\\\\b"'],
    ["a`b", '"a`b"'],
    ["a${b}c", '"a${b}c"'],
    ["a\uD800b", '"a�b"'],
    ["a\u{1F600}b", '"a\u{1F600}b"'],
  ];
  for (const [value, expected] of cases) {
    assertEquals(inspect(value), expected, String(value));
  }

  assertEquals(inspect(Symbol("x")), "Symbol(x)");
  assertEquals(inspect(Symbol("a b")), 'Symbol("a b")');
  assertEquals(inspect(Symbol("")), 'Symbol("")');
  assertEquals(inspect(Symbol()), "Symbol()");
  assertEquals(inspect(Symbol.iterator), "Symbol(Symbol.iterator)");
  assertEquals(inspect(Symbol("a-b")), 'Symbol("a-b")');
  assertEquals(inspect(Symbol("a.b")), "Symbol(a.b)");
  assertEquals(inspect(Symbol("a_b")), "Symbol(a_b)");
}

// --------------------------------------------- objects, arrays, collections
{
  assertEquals(inspect([1, 2, 3]), "[ 1, 2, 3 ]");
  assertEquals(inspect([]), "[]");
  assertEquals(inspect(new Array(3)), "[ <3 empty items> ]");
  // eslint-disable-next-line no-sparse-arrays -- a hole is what is inspected
  assertEquals(inspect([1, , 3]), "[ 1, <1 empty item>, 3 ]");
  assertEquals(inspect(Object.assign([1, 2], { x: 3 })), "[ 1, 2, x: 3 ]");
  assertEquals(inspect({ a: 1, b: "x" }), '{ a: 1, b: "x" }');
  assertEquals(inspect({ ["k-1"]: 2, z: 3 }), '{ "k-1": 2, z: 3 }');
  assertEquals(
    inspect(Object.assign(Object.create(null), { a: 1 })),
    "[Object: null prototype] { a: 1 }",
  );
  assertEquals(inspect(Object.create(null)), "[Object: null prototype] {}");
  assertEquals(inspect({ [Symbol("s")]: 1, a: 2 }), "{ a: 2, Symbol(s): 1 }");
  assertEquals(
    inspect({ [Symbol.toStringTag]: "Custom", a: 1 }),
    'Object [Custom] { a: 1, Symbol(Symbol.toStringTag): "Custom" }',
  );

  assertEquals(inspect(new Set([1, 2])), "Set(2) { 1, 2 }");
  assertEquals(inspect(new Map([["a", 1]])), 'Map(1) { "a" => 1 }');
  assertEquals(
    inspect(
      new Map([
        [{}, { a: 1 }],
        [1, 2],
      ]),
    ),
    "Map(2) { {} => { a: 1 }, 1 => 2 }",
  );
  assertEquals(inspect(new Set([{}, [1]])), "Set(2) { {}, [ 1 ] }");
  assertEquals(inspect(new WeakSet()), "WeakSet { <items unknown> }");
  assertEquals(inspect(new WeakMap()), "WeakMap { <items unknown> }");
  assertEquals(
    inspect(
      (function () {
        return arguments;
      })(1, 2),
    ),
    '[Arguments] { "0": 1, "1": 2 }',
  );

  // Map/Set iterators keep their prototype tag.
  const map = new Map([[1, 2]]);
  assertEquals(inspect(map.entries()), "[Map Entries] { [ 1, 2 ] }");
  assertEquals(inspect(map.keys()), "[Map Iterator] { 1 }");
  assertEquals(inspect(map.values()), "[Map Iterator] { 2 }");
  assertEquals(inspect(new Set([1]).values()), "[Set Iterator] { 1 }");
  assertEquals(inspect(new Set([1]).entries()), "[Set Entries] { [ 1, 1 ] }");
  // A bare array iterator only has the spec's Object tag.
  assertEquals(inspect([1].values()), "Object [Array Iterator] {}");
  assertEquals(inspect([1].entries()), "Object [Array Iterator] {}");

  // Circular references are marked and back-referenced.
  const circular = {};
  circular.self = circular;
  assertEquals(inspect(circular), "<ref *1> { self: [Circular *1] }");
}

// -------------------------------------------------------- special objects
{
  assertEquals(inspect(new Uint8Array([1, 2, 3])), "Uint8Array(3) [ 1, 2, 3 ]");
  assertEquals(inspect(new Float64Array([1.5])), "Float64Array(1) [ 1.5 ]");
  assertEquals(inspect(new BigInt64Array([1n])), "BigInt64Array(1) [ 1n ]");
  assertEquals(
    inspect(Object.assign(new Uint8Array([1, 2]), { x: 1 })),
    "Uint8Array(2) [ 1, 2, x: 1 ]",
  );
  const arrayBuffer = inspect(new ArrayBuffer(3));
  includes(arrayBuffer, "ArrayBuffer {", "ArrayBuffer");
  includes(arrayBuffer, "[Uint8Contents]: <00 00 00>", "ArrayBuffer");
  includes(arrayBuffer, "byteLength: 3", "ArrayBuffer");
  const sharedArrayBuffer = inspect(new SharedArrayBuffer(2));
  includes(sharedArrayBuffer, "SharedArrayBuffer {", "SharedArrayBuffer");
  includes(sharedArrayBuffer, "[Uint8Contents]: <00 00>", "SharedArrayBuffer");
  includes(sharedArrayBuffer, "byteLength: 2", "SharedArrayBuffer");
  const dv = inspect(new DataView(new ArrayBuffer(4)));
  includes(dv, "DataView {", "DataView");
  includes(dv, "byteLength: 4", "DataView");
  includes(dv, "[Uint8Contents]: <00 00 00 00>", "DataView");

  assertEquals(inspect(new Date(0)), "1970-01-01T00:00:00.000Z");
  assertEquals(inspect(new Date(8.64e15 + 1)), "Invalid Date");
  assertEquals(inspect(new Date(1700000000000)), "2023-11-14T22:13:20.000Z");
  assertEquals(inspect(/ab+c/gi), "/ab+c/gi");
  assertEquals(inspect(/a\/b/giu), "/a\\/b/giu");

  assertEquals(inspect(new Promise(() => {})), "Promise { <pending> }");
  assertEquals(inspect(Promise.resolve(1)), "Promise { 1 }");
  assertEquals(inspect(Promise.resolve(Promise.resolve(2))), "Promise { 2 }");

  // Boxed primitives.
  assertEquals(inspect(Object(1)), "[Number: 1]");
  assertEquals(inspect(Object("s")), '[String: "s"]');
  assertEquals(inspect(Object(true)), "[Boolean: true]");
  assertEquals(inspect(Object(1n)), "[BigInt: 1n]");
  assertEquals(inspect(Object(Symbol("s"))), "[Symbol: Symbol(s)]");
  assertEquals(
    inspect(Object.assign(Object(1), { x: 2 })),
    "[Number: 1] { x: 2 }",
  );

  // URL and Intl objects get a structured dump.
  const url = inspect(new URL("https://x.test/y?z"));
  includes(url, "URL {", "URL");
  includes(url, 'href: "https://x.test/y?z"', "URL");
  includes(url, 'origin: "https://x.test"', "URL");
  includes(url, 'search: "?z"', "URL");
  const locale = inspect(new Intl.Locale("en-US"));
  includes(locale, "Locale [Intl.Locale] {", "locale");
  includes(locale, 'baseName: "en-US"', "locale");
  assertEquals(
    inspect(new Intl.DateTimeFormat("en-US")),
    "DateTimeFormat [Intl.DateTimeFormat] {}",
  );

  // Module namespaces use a null prototype and sorted export names.
  const ns =
    await import("data:text/javascript,export const x=1; export default 2");
  assertEquals(inspect(ns), "[Module: null prototype] { default: 2, x: 1 }");

  // Functions and classes show their kind/source.
  function foo() {}
  const af = async function af() {};
  const gen = function* gen() {};
  const agen = async function* agen() {};
  class C {}
  assertEquals(inspect(foo), "[Function: foo]");
  assertEquals(
    inspect(() => 1),
    "[Function (anonymous)]",
  );
  assertEquals(
    inspect(function () {}),
    "[Function (anonymous)]",
  );
  assertEquals(inspect(af), "[AsyncFunction: af]");
  assertEquals(inspect(gen), "[GeneratorFunction: gen]");
  assertEquals(inspect(agen), "[AsyncGeneratorFunction: agen]");
  assertEquals(inspect(C), "[class C]");
  assertEquals(
    inspect(class extends Array {}),
    "[class (anonymous) extends Array]",
  );
  assertEquals(inspect(function f() {}.bind(null)), "[Function: bound f]");
  assertEquals(inspect(Array.prototype.map), "[Function: map]");
  assertEquals(inspect({ m() {} }.m), "[Function: m]");
  assertEquals(
    inspect(Object.assign(function f() {}, { a: 1 })),
    "[Function: f] { a: 1 }",
  );
  class Inst {
    // eslint-disable-next-line no-unused-private-class-members -- inspect must not show private fields
    #p = 1;
    own = 2;
    get g() {
      return 3;
    }
  }
  assertEquals(inspect(new Inst()), "Inst { own: 2 }");

  // Prototypes and showHidden on built-ins.
  assertEquals(inspect(Object.create({ a: 1 })), "{}");
  assertEquals(
    inspect(Object.create({ a: 1 }), { showHidden: true }),
    "{ a: 1 }",
  );
  assertEquals(inspect(Object.create(Array.prototype)), "Array {}");
  class Z {
    constructor() {
      this.x = 1;
    }
  }
  assertEquals(inspect(new Z()), "Z { x: 1 }");
  assertEquals(inspect(new Z(), { showHidden: true }), "Z { x: 1 }");
  const typedHidden = inspect(new Uint8Array([1]), { showHidden: true });
  includes(typedHidden, "[BYTES_PER_ELEMENT]: 1", "typed hidden");
  includes(typedHidden, "[length]: 1", "typed hidden");
  includes(typedHidden, "[byteLength]: 1", "typed hidden");
  assertEquals(inspect(/x/, { showHidden: true }), "/x/ { [lastIndex]: 0 }");
  assertEquals(inspect(new WeakMap(), { showHidden: true }), "WeakMap {  }");
  includes(
    inspect(new ArrayBuffer(2), { maxArrayLength: 1 }),
    "[Uint8Contents]: <00 ... 1 more byte>",
    "array buffer truncation",
  );
  // sorted applies to Map and Set entries too.
  assertEquals(
    inspect(
      new Map([
        [2, 3],
        [1, 1],
      ]),
      { sorted: true },
    ),
    "Map(2) { 1 => 1, 2 => 3 }",
  );
  assertEquals(
    inspect(new Set([3, 1, 2]), { sorted: true }),
    "Set(3) { 1, 2, 3 }",
  );

  // Proxies: transparent by default, target+handler with showProxy.
  const proxy = new Proxy({ a: 1 }, {});
  assertEquals(inspect(proxy), "{ a: 1 }");
  assertEquals(inspect(proxy, { showProxy: true }), "Proxy [ { a: 1 }, {} ]");
  assertEquals(
    inspect({ p: new Proxy({ a: 1 }, {}) }, { showProxy: true }),
    "{ p: Proxy [ { a: 1 }, {} ] }",
  );
  const revocable = Proxy.revocable({}, {});
  revocable.revoke();
  let revokedErr;
  try {
    inspect(revocable.proxy);
  } catch (e) {
    revokedErr = e;
  }
  assert(revokedErr instanceof TypeError);
  includes(revokedErr.message, "revoked", "revoked proxy");
}

// ---------------------------------------------------------------- options
{
  assertEquals(
    inspect({ a: { b: { c: 1 } } }, { depth: 0 }),
    "{ a: [Object] }",
  );
  assertEquals(
    inspect({ a: { b: { c: 1 } } }, { depth: 1 }),
    "{ a: { b: [Object] } }",
  );
  assertEquals(
    inspect({ a: { b: { c: 1 } } }, { depth: null }),
    "{ a: { b: { c: 1 } } }",
  );
  assertEquals(inspect([[1, [2]]], { depth: 1 }), "[ [ 1, [Array] ] ]");

  assertEquals(inspect({ b: 1, a: 2 }, { sorted: true }), "{ a: 2, b: 1 }");
  assertEquals(
    inspect({ b: 1, a: 2, c: 3 }, { sorted: (a, b) => b.localeCompare(a) }),
    "{ c: 3, b: 1, a: 2 }",
  );

  assertEquals(
    inspect([1, 2, 3, 4], { maxArrayLength: 2 }),
    "[ 1, 2, ... 2 more items ]",
  );
  assertEquals(
    inspect([1, 2, 3, 4], { maxArrayLength: 0 }),
    "[ ... 4 more items ]",
  );
  assertEquals(
    inspect([1, 2, 3], { iterableLimit: 1 }),
    "[ 1, ... 2 more items ]",
  );
  assertEquals(
    inspect(new Uint8Array([1, 2, 3]), { maxArrayLength: 1 }),
    "Uint8Array(3) [ 1, ... 2 more items ]",
  );
  assertEquals(
    inspect("abcdef", { maxStringLength: 2 }),
    '"ab"... 4 more characters',
  );
  assertEquals(
    inspect("abcd", { maxStringLength: 1 }),
    '"a"... 3 more characters',
  );
  assertEquals(inspect("abcdef", { maxStringLength: null }), '"abcdef"');
  assertEquals(
    inspect("abcdef", { strAbbreviateSize: 2 }),
    '"ab"... 4 more characters',
  );
  // Truncating mid-surrogate-pair drops the pair.
  assertEquals(
    inspect("a\u{1F600}b", { maxStringLength: 2 }),
    '"a"... 2 more characters',
  );

  // breakLength / compact / trailingComma / indentation.
  assertEquals(
    inspect({ a: 1, b: 2 }, { breakLength: 0 }),
    "{\n  a: 1,\n  b: 2\n}",
  );
  assertEquals(inspect([1, 2, 3], { breakLength: 0 }), "[\n  1,\n  2,\n  3\n]");
  assertEquals(
    inspect("line one\nline two\nline three", { breakLength: 1 }),
    '"line one\\n" +\n  "line two\\n" +\n  "line three"',
  );
  assertEquals(
    inspect({ a: 1, b: 2 }, { compact: true, breakLength: 1 }),
    "{ a: 1,\n  b: 2 }",
  );
  assertEquals(inspect([1], { compact: false }), "[\n  1\n]");
  assertEquals(
    inspect({ a: 1, b: 2 }, { trailingComma: true, breakLength: 0 }),
    "{\n  a: 1,\n  b: 2,\n}",
  );
  assertEquals(
    inspect([1, 2], { trailingComma: true, breakLength: 0 }),
    "[\n  1,\n  2,\n]",
  );
  assertEquals(
    inspect({ a: 1, b: 2 }, { breakLength: 0, indentationLvl: 4 }),
    "{\n      a: 1,\n      b: 2\n    }",
  );

  // Quote selection and escape handling.
  assertEquals(inspect("hi", { quotes: ["'"] }), "'hi'");
  assertEquals(inspect("hi", { quotes: ['"'] }), '"hi"');
  assertEquals(inspect("a\tb\nc", { escapeSequences: true }), '"a\\tb\\nc"');
  assertEquals(inspect("a\tb", { escapeSequences: false }), '"a\tb"');
  assertEquals(inspect("a'b", { escapeSequences: false }), '"a\'b"');

  // Accessor display.
  const getterObj = {
    get x() {
      return 1;
    },
    set y(v) {},
  };
  assertEquals(inspect(getterObj), "{ x: [Getter], y: [Setter] }");
  assertEquals(
    inspect(getterObj, { getters: true }),
    "{ x: [Getter: 1], y: [Setter] }",
  );
  assertEquals(
    inspect(getterObj, { getters: "get" }),
    "{ x: [Getter: 1], y: [Setter] }",
  );
  assertEquals(
    inspect(getterObj, { getters: "set" }),
    "{ x: [Getter], y: [Setter] }",
  );
  assertEquals(
    inspect(getterObj, { getters: false }),
    "{ x: [Getter], y: [Setter] }",
  );
  const throwingGetter = {
    get x() {
      throw new Error("nope");
    },
  };
  assertEquals(inspect(throwingGetter), "{ x: [Getter] }");
  assertEquals(
    inspect(throwingGetter, { getters: true }),
    "{ x: [Getter: <Inspection threw (nope)>] }",
  );

  // Hidden properties and prototype getters.
  const hidden = Object.defineProperty({ a: 1 }, "h", {
    value: 2,
    enumerable: false,
  });
  assertEquals(inspect(hidden), "{ a: 1 }");
  assertEquals(inspect(hidden, { showHidden: true }), "{ a: 1, [h]: 2 }");
  class ProtoProps {
    own = 1;
    get g() {
      return 3;
    }
  }
  assertEquals(
    inspect(new ProtoProps(), { showHidden: true, getters: true }),
    "ProtoProps { own: 1, [g]: [Getter: 3] }",
  );
  assertEquals(
    inspect(new ProtoProps(), { showHidden: true }),
    "ProtoProps { own: 1, [g]: [Getter] }",
  );
}

// -------------------------------------------------------- custom inspect
{
  const DENO = Symbol.for("Deno.customInspect");
  const PRIVATE = Symbol.for("Deno.privateCustomInspect");
  const NODE = Symbol.for("nodejs.util.inspect.custom");

  assertEquals(
    inspect(
      {
        [DENO](ins, opts) {
          return `D:${opts.depth}:${typeof opts.stylize}`;
        },
      },
      { depth: 3 },
    ),
    "D:3:function",
  );
  assertEquals(
    inspect({
      [PRIVATE]() {
        return "P";
      },
    }),
    "P",
  );
  assertEquals(
    inspect(
      {
        [NODE](depth) {
          return `N:${depth}`;
        },
      },
      { depth: 2 },
    ),
    "N:2",
  );
  // A returned non-string is inspected in turn.
  assertEquals(
    inspect({
      [NODE]() {
        return { a: 1 };
      },
    }),
    "{ a: 1 }",
  );
  // Returning `this` falls back to the normal object representation.
  includes(
    inspect({
      [NODE]() {
        return this;
      },
    }),
    "[Function: [nodejs.util.inspect.custom]]",
    "return this",
  );
  // A non-function value is ignored.
  assertEquals(
    inspect({ [NODE]: 42 }),
    "{ Symbol(nodejs.util.inspect.custom): 42 }",
  );
  // The node hook receives the inspect function as its third argument.
  assertEquals(
    inspect({
      [NODE](d, o, ins) {
        return ins("X");
      },
    }),
    '"X"',
  );
  // Prototype methods are found on instances.
  assertEquals(
    inspect(
      Object.create({
        [NODE]() {
          return "from-proto";
        },
      }),
    ),
    "from-proto",
  );
  // customInspect:false disables both protocols.
  includes(
    inspect(
      {
        [DENO]() {
          return "D";
        },
      },
      { customInspect: false },
    ),
    "Symbol(Deno.customInspect)",
    "customInspect:false",
  );
  includes(
    inspect(
      {
        [NODE]() {
          return "N";
        },
      },
      { customInspect: false },
    ),
    "Symbol(nodejs.util.inspect.custom)",
    "customInspect:false",
  );
  // userOptions are forwarded to the hook.
  assertEquals(
    inspect(
      {
        [DENO](ins, opts) {
          return String(opts.foo);
        },
      },
      { userOptions: { foo: "FOO" } },
    ),
    "FOO",
  );
}

// ------------------------------------------------------------ error output
{
  // Real errors: assert only the stable head and that a stack is present.
  for (const [err, name] of [
    [new Error("boom"), "Error"],
    [new TypeError("bad"), "TypeError"],
    [new RangeError("r"), "RangeError"],
    [new SyntaxError("s"), "SyntaxError"],
    [new ReferenceError("r"), "ReferenceError"],
    [new URIError("u"), "URIError"],
    [new EvalError("e"), "EvalError"],
    [new DOMException("d", "AbortError"), "AbortError"],
  ]) {
    const out = inspect(err);
    assertEquals(firstLine(out), `${name}: ${err.message}`);
    includes(out, "\n    at ", `${name} stack`);
  }
  assertEquals(firstLine(inspect(new Error())), "Error");
  assertEquals(
    firstLine(inspect(new Error("boom"), { colors: false })),
    "Error: boom",
  );

  // Own enumerable properties are appended after the stack.
  const withProps = new Error("x");
  withProps.code = 7;
  withProps.meta = { z: 1 };
  const propsOut = inspect(withProps);
  includes(propsOut, "\n  code: 7,", "error props");
  includes(propsOut, "meta: { z: 1 }", "error props");

  // showHidden exposes stack/name/message as regular properties.
  const hiddenErr = new Error("x");
  const hiddenOut = inspect(hiddenErr, { showHidden: true });
  includes(hiddenOut, "[stack]: [Getter/Setter]", "hidden error");
  includes(hiddenOut, '[message]: "x"', "hidden error");

  // AggregateError lists its errors.
  const agg = inspect(
    new AggregateError([new Error("a"), new Error("b")], "agg"),
  );
  assertEquals(firstLine(agg), "AggregateError: agg");
  includes(agg, "[errors]: [", "aggregate");

  // cause is attached as a nested error.
  const withCause = inspect(new Error("outer", { cause: new Error("inner") }));
  assertEquals(firstLine(withCause), "Error: outer");
  includes(withCause, "[cause]: Error: inner", "cause");

  // A non-error cause is still shown.
  includes(inspect(new Error("o", { cause: 5 })), "[cause]: 5", "cause value");

  // Synthetic stacks pin down the stack-rewriting rules without depending on
  // file paths or line numbers.
  const stackError = (name, message, stack) => {
    const err = new Error(message);
    err.name = name;
    err.stack = stack;
    return inspect(err);
  };
  assertEquals(
    stackError(
      "Error",
      "x",
      "Error: x\n    at a (file:1:1)\n    at b (file:2:1)",
    ),
    "Error: x\n    at a (file:1:1)\n    at b (file:2:1)",
  );
  // A custom name ending in "Error" that matches the stack gets the
  // `Error [Name]` prefix.
  assertEquals(
    stackError("MyError", "x", "MyError: x\n    at a (file:1:1)"),
    "Error [MyError]: x\n    at a (file:1:1)",
  );
  // A name not matching the stack is left alone but shown as a property.
  const otherName = stackError("Other", "x", "Error: x\n    at a (file:1:1)");
  includes(otherName, 'name: "Other"', "renamed error");
  assertEquals(firstLine(otherName), "Error: x");
  // A stack that already uses the custom name is unchanged.
  assertEquals(
    stackError("Other", "x", "Other: x\n    at a (file:1:1)"),
    "Other: x\n    at a (file:1:1)",
  );
  // Stack-less errors are bracketed.
  assertEquals(stackError("Error", "x", "weirdError"), "[weirdError]");
  assertEquals(
    stackError("WeirdError", "x", "WeirdError"),
    "[Error [WeirdError]]",
  );
  const boomStack = new Error("x");
  boomStack.stack = "boom\n    at a (file:1:1)";
  assertEquals(inspect(boomStack), "boom\n    at a (file:1:1)");

  // Non-string stack values are inspected and bracketed.
  const objStack = new Error("x");
  objStack.stack = { a: 1 };
  assertEquals(inspect(objStack), "[Error: x\n    {\n      a: 1\n    }]");
  const boolStack = new Error("x");
  boolStack.stack = false;
  assertEquals(inspect(boolStack), "[Error: x]");
  const numStack = new Error("x");
  numStack.stack = 1;
  assertEquals(inspect(numStack), "[Error: x\n    1]");

  // A throwing stack getter is ignored.
  const throwingStack = new Error("x");
  Object.defineProperty(throwingStack, "stack", {
    get() {
      throw new Error("no");
    },
  });
  assertEquals(inspect(throwingStack), "[Error: x]");

  // An error with no stack is bracketed using Error.prototype.toString.
  const protoErr = Object.create(Error.prototype);
  protoErr.name = "Custom";
  protoErr.message = "msg";
  assertEquals(inspect(protoErr), "[Custom: msg]");
  // The Error.prototype.toString rules: defaults, empty parts.
  assertEquals(inspect(Object.create(Error.prototype)), "[Error]");
  const emptyBoth = Object.create(Error.prototype);
  emptyBoth.name = "";
  emptyBoth.message = "";
  assertEquals(inspect(emptyBoth), "[]");
  const nameOnly = Object.create(Error.prototype);
  nameOnly.name = "X";
  assertEquals(inspect(nameOnly), "[X]");
  const messageOnly = Object.create(Error.prototype);
  messageOnly.message = "M";
  assertEquals(inspect(messageOnly), "[Error: M]");

  // A non-string name is shown as an annotation in the prefix.
  assertEquals(
    stackError(42, "x", "Error 42: x\n    at a"),
    "Error 42 [Error]: x\n    at a",
  );
  assertEquals(
    stackError(42, "x", "42: x\n    at a"),
    "42 [Error]: x\n    at a",
  );
  // An empty name does not duplicate the "Error" prefix (or stack).
  const emptyName = new Error("x");
  emptyName.name = "";
  emptyName.stack = "XYZ";
  assertEquals(inspect(emptyName), "[XYZ]");
  const emptyNameStack = new Error("x");
  emptyNameStack.name = "";
  emptyNameStack.stack = "Error: x";
  assertEquals(inspect(emptyNameStack), "[Error: x]");

  // If name/message conversion throws while producing a stack, the error
  // falls back to Object.prototype.toString.
  const badName = new Error("x");
  badName.stack = 1;
  Object.defineProperty(badName, "name", { value: Object.create(null) });
  assertEquals(inspect(badName), "[object Error]");
  const badMessage = new Error("x");
  badMessage.stack = 1;
  Object.defineProperty(badMessage, "message", { value: Object.create(null) });
  assertEquals(inspect(badMessage), "[object Error]");
  const tagName = new Error("x");
  tagName.stack = 1;
  tagName[Symbol.toStringTag] = "Taggy";
  includes(inspect(tagName), "[Error [Taggy]: x", "toStringTag error");

  // Throwing name/message getters are ignored, with and without showHidden.
  const bothGetters = new Error("x");
  Object.defineProperty(bothGetters, "message", {
    get() {
      throw new Error("m");
    },
  });
  Object.defineProperty(bothGetters, "name", {
    get() {
      throw new Error("n");
    },
  });
  assertEquals(firstLine(inspect(bothGetters)), "Error");
  const nameThrowHidden = new Error("x");
  Object.defineProperty(nameThrowHidden, "name", {
    get() {
      throw 5;
    },
  });
  const nameThrowOut = inspect(nameThrowHidden, { showHidden: true });
  includes(nameThrowOut, "[name]: [Getter]", "throwing name");
  includes(nameThrowOut, '[message]: "x"', "throwing name");
  const msgThrowHidden = new Error("x");
  Object.defineProperty(msgThrowHidden, "message", {
    get() {
      throw 5;
    },
  });
  const msgThrowOut = inspect(msgThrowHidden, { showHidden: true });
  includes(msgThrowOut, "[message]: [Getter]", "throwing message");

  // Enumerable stack/message/name keys are removed when they are already
  // represented by the stack string.
  const enumStack = new Error("x");
  Object.defineProperty(enumStack, "stack", {
    value: "Error: x\n    at a",
    enumerable: true,
  });
  assertEquals(inspect(enumStack), "Error: x\n    at a");
  const enumMessage = new Error("x");
  enumMessage.stack = "Error: x\n    at a";
  Object.defineProperty(enumMessage, "message", {
    value: "nomatch",
    enumerable: true,
  });
  assertEquals(
    inspect(enumMessage),
    'Error: x\n    at a {\n  message: "nomatch"\n}',
  );
  const enumMessageMatch = new Error("x");
  enumMessageMatch.stack = "Error: x\n    at a";
  Object.defineProperty(enumMessageMatch, "message", {
    value: "x",
    enumerable: true,
  });
  assertEquals(inspect(enumMessageMatch), "Error: x\n    at a");
  const enumName = new Error("x");
  enumName.stack = "Error: x\n    at a";
  Object.defineProperty(enumName, "name", { value: "Foo", enumerable: true });
  assertEquals(inspect(enumName), 'Error: x\n    at a {\n  name: "Foo"\n}');
  const enumNameMatch = new Error("x");
  enumNameMatch.stack = "Error: x\n    at a";
  Object.defineProperty(enumNameMatch, "name", {
    value: "Error",
    enumerable: true,
  });
  assertEquals(inspect(enumNameMatch), "Error: x\n    at a");
  // Non-string name/message keys are always hidden.
  const enumNameNum = new Error("x");
  enumNameNum.stack = "Error: x\n    at a";
  Object.defineProperty(enumNameNum, "name", { value: 5, enumerable: true });
  assertEquals(inspect(enumNameNum), "Error: x\n    at a");
  const enumMessageNum = new Error("x");
  enumMessageNum.stack = "Error: x\n    at a";
  Object.defineProperty(enumMessageNum, "message", {
    value: 5,
    enumerable: true,
  });
  assertEquals(inspect(enumMessageNum), "Error: x\n    at a");

  // A non-string message is shown as a value when hidden props are on.
  const numMessage = new Error("x");
  numMessage.stack = "S";
  Object.defineProperty(numMessage, "message", { value: 5 });
  assertEquals(
    inspect(numMessage, { showHidden: true }),
    "[S] { [stack]: [Getter/Setter], [message]: 5 }",
  );
  // AggregateError's errors array is shown with showHidden too.
  const hiddenAgg = inspect(new AggregateError([new Error("a")], "agg"), {
    showHidden: true,
  });
  includes(hiddenAgg, "[errors]: [", "hidden aggregate");
  includes(hiddenAgg, "[length]: 1", "hidden aggregate");

  // A constructor-less stack starting with a class-like name is preserved.
  const noCtor = new Error("x");
  noCtor.constructor = undefined;
  noCtor.name = undefined;
  noCtor.stack = "Foo: bar\n    at a";
  const noCtorOut = inspect(noCtor);
  includes(noCtorOut, "Foo: bar", "constructor-less stack");
  const noCtorWeird = new Error("x");
  noCtorWeird.constructor = undefined;
  noCtorWeird.name = undefined;
  noCtorWeird.stack = "WeirdError";
  includes(inspect(noCtorWeird), "[WeirdError]", "constructor-less weird");
  const noCtorPlain = new Error("x");
  noCtorPlain.constructor = undefined;
  noCtorPlain.name = undefined;
  noCtorPlain.stack = "something goes here";
  includes(
    inspect(noCtorPlain),
    "[something goes here]",
    "constructor-less plain",
  );

  // Frames identical to the cause's frames are collapsed.
  const cause = new Error("c");
  cause.stack =
    "Error: c\n    at a (f:1:1)\n    at b (f:2:1)\n    at c (f:3:1)\n    at d (f:4:1)";
  const outer = new Error("o", { cause });
  outer.stack =
    "Error: o\n    at x (f:0:1)\n    at a (f:1:1)\n    at b (f:2:1)\n    at c (f:3:1)\n    at d (f:4:1)\n    at y (f:5:1)";
  const collapsed = inspect(outer);
  includes(
    collapsed,
    "... 2 lines matching cause stack trace ...",
    "cause collapse",
  );
  includes(collapsed, "[cause]: Error: c", "cause collapse");

  // Repeated frames in long stacks are collapsed.
  const repeated = new Error("x");
  repeated.stack =
    "Error: x\n" + "    at a\n    at b\n    at c\n".repeat(4) + "    at z";
  includes(
    inspect(repeated),
    "... collapsed 9 duplicate lines matching above 3 lines 3 times...",
    "duplicate collapse",
  );

  // Long stacks without duplicates are printed in full.
  const longStack = new Error("x");
  longStack.stack =
    "Error: x\n" +
    Array.from({ length: 12 }, (_, i) => `    at f${i}`).join("\n");
  const longOut = inspect(longStack);
  includes(longOut, "    at f11", "long stack");
  assert(!longOut.includes("collapsed"), "long stack is not collapsed");
}

// ----------------------------------------------------------------- colors
{
  // Passing colors:true adds SGR escapes but not text.
  const value = { a: 1, b: "s", c: [1], d: new Map([[1, 2]]), e: /x/g };
  const plain = inspect(value);
  const colored = inspect(value, { colors: true });
  assert(colored !== plain, "colored output differs");
  includes(colored, "\x1b[", "colored output");
  assertEquals(stripColors(colored), plain, "colored text");

  for (const primitive of [1, "s", true, null, undefined, 1n, Symbol("x")]) {
    assertEquals(
      stripColors(inspect(primitive, { colors: true })),
      inspect(primitive),
    );
  }

  // Error stacks in color mode: ext:/node: frames are styled, internal frames
  // are filtered, and node_modules/cwd paths are marked.
  const frames = [
    "Error: x",
    "    at ext:deno_web/foo.js:1:1",
    "    at file:///tmp/m.js:1:1",
    "    at node:internal/x:1:1",
    "    at /cwd/node_modules/pkg/x.js:1:1",
    "    at eventLoopTick (ext:core/01_core.js:1:1)",
    "    at __node_internal_foo (node:internal/x:1:1)",
    "    at denoErrorToNodeError (ext:core/02.js:1:1)",
    "    at __drainNextTickAndMacrotasks (node:internal/y:1:1)",
    "    at file:///cwd/script.js:2:3",
  ];
  // Frames below the cwd get marked as well (POSIX paths only).
  if (Deno.build.os !== "windows") {
    const cwd = Deno.cwd();
    frames.push(
      `    at file://${cwd}/script.js:2:3`,
      `    at file://${cwd}/node_modules/pkg/x.js:1:1`,
      `    at ${cwd}/plain.js:1:1`,
      // Function-prefixed and parenthesized frames.
      `    at fn (file://${cwd}/script.js:2:3)`,
      // Namespaced node_modules package.
      `    at fn (file://${cwd}/node_modules/@scope/pkg/x.js:1:1)`,
      `    at file://${cwd}/node_modules/pkg/x.js:1:1)`,
      // "node_modules" not preceded/followed by a separator is left alone.
      `    at node_modules/pkg/x.js:1:1`,
      `    at node_modules`,
      `    at xnode_modules/pkg/x.js`,
    );
  }
  const err = new Error("x");
  err.stack = frames.join("\n");
  const errPlain = inspect(err);
  const errColored = inspect(err, { colors: true });
  includes(errColored, "\x1b[", "colored stack");
  assertEquals(stripColors(errColored), errPlain, "colored stack text");
  assert(!errPlain.includes("eventLoopTick"), "internal frames filtered");
}

// --------------------------------------- console.log formatting specifiers
console.log("plain", 1, { a: 1 });
console.log("%s|%d|%i|%f", "s", 1.9, 1.9, 1.9);
console.log("%j", { a: 1 });
console.log("%o", "x");
console.log("%O", "x");
console.log("%c dropped", "color:red");
console.log("%%");
console.log("%s");
console.log("ok");
