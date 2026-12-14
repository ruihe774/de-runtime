// Copyright 2018-2026 the Deno authors. MIT license.

// Adapted from https://github.com/jsdom/webidl-conversions.
// Copyright Domenic Denicola. Licensed under BSD-2-Clause License.
// Original license at https://github.com/jsdom/webidl-conversions/blob/master/LICENSE.md.

import { core, internals, primordials } from "ext:core/mod.js";
const { isArrayBuffer, isDataView, isSharedArrayBuffer, isTypedArray } = core;
const {
  ArrayBufferIsView,
  ArrayPrototypeForEach,
  ArrayPrototypeJoin,
  ArrayPrototypeMap,
  ArrayPrototypePush,
  ArrayPrototypeSlice,
  ArrayPrototypeSort,
  ArrayIteratorPrototype,
  BigInt,
  BigIntAsIntN,
  BigIntAsUintN,
  DataViewPrototypeGetBuffer,
  Float32Array,
  Float64Array,
  FunctionPrototypeBind,
  FunctionPrototypeCall,
  Int16Array,
  Int32Array,
  Int8Array,
  MathFloor,
  MathFround,
  MathMax,
  MathMin,
  MathPow,
  MathRound,
  MathTrunc,
  Number,
  SymbolFor,
  NumberIsFinite,
  NumberIsNaN,
  NumberMAX_SAFE_INTEGER,
  NumberMIN_SAFE_INTEGER,
  ObjectAssign,
  ObjectCreate,
  ObjectDefineProperties,
  ObjectDefineProperty,
  ObjectFreeze,
  ObjectGetOwnPropertyDescriptor,
  ObjectGetOwnPropertyDescriptors,
  ObjectGetPrototypeOf,
  ObjectHasOwn,
  ObjectPrototypeIsPrototypeOf,
  ObjectIs,
  ObjectSetPrototypeOf,
  PromisePrototypeThen,
  PromiseReject,
  PromiseResolve,
  ReflectDefineProperty,
  ReflectGetOwnPropertyDescriptor,
  ReflectHas,
  ReflectOwnKeys,
  RegExpPrototypeTest,
  SafeRegExp,
  SafeSet,
  SetPrototypeEntries,
  SetPrototypeForEach,
  SetPrototypeKeys,
  SetPrototypeValues,
  SetPrototypeHas,
  SetPrototypeClear,
  SetPrototypeDelete,
  SetPrototypeAdd,
  String,
  StringPrototypeCharCodeAt,
  StringPrototypeToWellFormed,
  Symbol,
  SymbolIterator,
  SymbolAsyncIterator,
  SymbolPrototypeToString,
  SymbolToStringTag,
  TypedArrayPrototypeGetBuffer,
  TypedArrayPrototypeGetSymbolToStringTag,
  TypeError,
  Uint16Array,
  Uint32Array,
  Uint8Array,
  Uint8ClampedArray,
  SetPrototypeGetSize,
} = primordials;

// Shared empty options object used as the default for `opts` parameters in
// converter functions, so callers that omit `opts` (the common case) don't
// allocate a fresh `{ __proto__: null }` on every call. Converters only read
// from `opts` -- never mutate -- so a shared frozen object is safe.
const EMPTY_OPTS = ObjectFreeze(ObjectSetPrototypeOf({}, null));

function makeException(
  ErrorType: ErrorConstructor,
  message: string,
  prefix?: string,
  context?: string,
  code: string | undefined = undefined,
) {
  const err: Error & { code?: string } = new ErrorType(
    `${prefix ? prefix + ": " : ""}${context ? context : "Value"} ${message}`,
  );
  // Optional Node-compatible error code (e.g. ERR_INVALID_ARG_TYPE) so that
  // node:* consumers observing `err.code` behave the same as on Node.
  if (code !== undefined) {
    err.code = code;
  }
  return err;
}

function toNumber(value: unknown) {
  if (typeof value === "bigint") {
    throw new TypeError("Cannot convert a BigInt value to a number");
  }
  return Number(value);
}

function type(V: unknown) {
  if (V === null) {
    return "Null";
  }
  switch (typeof V) {
    case "undefined":
      return "Undefined";
    case "boolean":
      return "Boolean";
    case "number":
      return "Number";
    case "string":
      return "String";
    case "symbol":
      return "Symbol";
    case "bigint":
      return "BigInt";
    case "object":
    // Falls through
    case "function":
    // Falls through
    default:
      // Per ES spec, typeof returns an implementation-defined value that is not any of the existing ones for
      // uncallable non-standard exotic objects. Yet Type() which the Web IDL spec depends on returns Object for
      // such cases. So treat the default case as an object.
      return "Object";
  }
}

// Round x to the nearest integer, choosing the even integer if it lies halfway between two.
function evenRound(x: number): number {
  // There are four cases for numbers with fractional part being .5:
  //
  // case |     x     | floor(x) | round(x) | expected | x <> 0 | x % 1 | x & 1 |   example
  //   1  |  2n + 0.5 |  2n      |  2n + 1  |  2n      |   >    |  0.5  |   0   |  0.5 ->  0
  //   2  |  2n + 1.5 |  2n + 1  |  2n + 2  |  2n + 2  |   >    |  0.5  |   1   |  1.5 ->  2
  //   3  | -2n - 0.5 | -2n - 1  | -2n      | -2n      |   <    | -0.5  |   0   | -0.5 ->  0
  //   4  | -2n - 1.5 | -2n - 2  | -2n - 1  | -2n - 2  |   <    | -0.5  |   1   | -1.5 -> -2
  // (where n is a non-negative integer)
  //
  // Branch here for cases 1 and 4
  if (
    (x > 0 && x % 1 === +0.5 && (x & 1) === 0) ||
    (x < 0 && x % 1 === -0.5 && (x & 1) === 1)
  ) {
    return censorNegativeZero(MathFloor(x));
  }

  return censorNegativeZero(MathRound(x));
}

function integerPart(n: number): number {
  return censorNegativeZero(MathTrunc(n));
}

function sign(x: number) {
  return x < 0 ? -1 : 1;
}

function modulo(x: number, y: number) {
  // https://tc39.github.io/ecma262/#eqn-modulo
  // Note that http://stackoverflow.com/a/4467559/3191 does NOT work for large modulos
  const signMightNotMatch = x % y;
  if (sign(y) !== sign(signMightNotMatch)) {
    return signMightNotMatch + y;
  }
  return signMightNotMatch;
}

function censorNegativeZero(x: number): number {
  return x === 0 ? 0 : x;
}

function createIntegerConversion(
  bitLength: number,
  typeOpts: { unsigned?: boolean },
) {
  const isSigned = !typeOpts.unsigned;

  let lowerBound;
  let upperBound;
  if (bitLength === 64) {
    upperBound = NumberMAX_SAFE_INTEGER;
    lowerBound = !isSigned ? 0 : NumberMIN_SAFE_INTEGER;
  } else if (!isSigned) {
    lowerBound = 0;
    upperBound = MathPow(2, bitLength) - 1;
  } else {
    lowerBound = -MathPow(2, bitLength - 1);
    upperBound = MathPow(2, bitLength - 1) - 1;
  }

  const twoToTheBitLength = MathPow(2, bitLength);
  const twoToOneLessThanTheBitLength = MathPow(2, bitLength - 1);

  return (
    V: unknown,
    prefix: string | undefined,
    context: string | undefined,
    opts?: ConverterOptions,
  ) => {
    let x = toNumber(V);
    x = censorNegativeZero(x);

    if (opts && opts.enforceRange) {
      if (!NumberIsFinite(x)) {
        throw makeException(
          TypeError,
          "is not a finite number",
          prefix,
          context,
        );
      }

      x = integerPart(x);

      if (x < lowerBound || x > upperBound) {
        throw makeException(
          TypeError,
          `is outside the accepted range of ${lowerBound} to ${upperBound}, inclusive`,
          prefix,
          context,
        );
      }

      return x;
    }

    if (!NumberIsNaN(x) && opts && opts.clamp) {
      x = MathMin(MathMax(x, lowerBound), upperBound);
      x = evenRound(x);
      return x;
    }

    if (!NumberIsFinite(x) || x === 0) {
      return 0;
    }
    x = integerPart(x);

    // Math.pow(2, 64) is not accurately representable in JavaScript, so try to avoid these per-spec operations if
    // possible. Hopefully it's an optimization for the non-64-bitLength cases too.
    if (x >= lowerBound && x <= upperBound) {
      return x;
    }

    // These will not work great for bitLength of 64, but oh well. See the README for more details.
    x = modulo(x, twoToTheBitLength);
    if (isSigned && x >= twoToOneLessThanTheBitLength) {
      return x - twoToTheBitLength;
    }
    return x;
  };
}

function createLongLongConversion(
  bitLength: number,
  { unsigned }: { unsigned?: boolean },
) {
  const upperBound = NumberMAX_SAFE_INTEGER;
  const lowerBound = unsigned ? 0 : NumberMIN_SAFE_INTEGER;
  const asBigIntN = unsigned ? BigIntAsUintN : BigIntAsIntN;

  return (
    V: unknown,
    prefix: string | undefined,
    context: string | undefined,
    opts?: ConverterOptions,
  ) => {
    let x = toNumber(V);
    x = censorNegativeZero(x);

    if (opts && opts.enforceRange) {
      if (!NumberIsFinite(x)) {
        throw makeException(
          TypeError,
          "is not a finite number",
          prefix,
          context,
        );
      }

      x = integerPart(x);

      if (x < lowerBound || x > upperBound) {
        throw makeException(
          TypeError,
          `is outside the accepted range of ${lowerBound} to ${upperBound}, inclusive`,
          prefix,
          context,
        );
      }

      return x;
    }

    if (!NumberIsNaN(x) && opts && opts.clamp) {
      x = MathMin(MathMax(x, lowerBound), upperBound);
      x = evenRound(x);
      return x;
    }

    if (!NumberIsFinite(x) || x === 0) {
      return 0;
    }

    let xBigInt = BigInt(integerPart(x));
    xBigInt = asBigIntN(bitLength, xBigInt);
    return Number(xBigInt);
  };
}

/** The converters of the IDL types, by IDL name. Other extensions register theirs here. */
interface Converters extends RegisteredConverters {
  any: Converter<unknown>;
  boolean: Converter<boolean>;
  byte: Converter<number>;
  octet: Converter<number>;
  short: Converter<number>;
  "unsigned short": Converter<number>;
  "unsigned short?": Converter<number | null>;
  long: Converter<number>;
  "unsigned long": Converter<number>;
  "unsigned long?": Converter<number | null>;
  "long long": Converter<number>;
  "unsigned long long": Converter<number>;
  float: Converter<number>;
  "unrestricted float": Converter<number>;
  double: Converter<number>;
  "unrestricted double": Converter<number>;
  "unrestricted double?": Converter<number | null>;
  DOMString: Converter<string>;
  ByteString: Converter<string>;
  USVString: Converter<string>;
  object: Converter<object>;
  ArrayBuffer: Converter<ArrayBuffer>;
  DataView: Converter<DataView>;
  ArrayBufferView: Converter<ArrayBufferView>;
  DOMTimeStamp: Converter<number>;
  DOMHighResTimeStamp: Converter<number>;
  Int8Array: Converter<Int8Array>;
  Int16Array: Converter<Int16Array>;
  Int32Array: Converter<Int32Array>;
  Uint8Array: Converter<Uint8Array>;
  Uint16Array: Converter<Uint16Array>;
  Uint32Array: Converter<Uint32Array>;
  Uint8ClampedArray: Converter<Uint8ClampedArray>;
  Float32Array: Converter<Float32Array>;
  Float64Array: Converter<Float64Array>;
  BufferSource: Converter<ArrayBuffer | ArrayBufferView>;
  Function: Converter<CallbackFunction>;
  VoidFunction: Converter<CallbackFunction>;
  "UVString?": Converter<string | null>;
  "sequence<double>": Converter<number[]>;
  "sequence<unrestricted double>": Converter<number[]>;
  "sequence<object>": Converter<object[]>;
  "Promise<undefined>": Converter<Promise<undefined>>;
  "sequence<ByteString>": Converter<string[]>;
  "sequence<sequence<ByteString>>": Converter<string[][]>;
  "record<ByteString, ByteString>": Converter<Record<string, string>>;
  "sequence<USVString>": Converter<string[]>;
  "sequence<sequence<USVString>>": Converter<string[][]>;
  "record<USVString, USVString>": Converter<Record<string, string>>;
  "sequence<DOMString>": Converter<string[]>;
}

// An array, as upstream has it; only the named properties are used.
const converters = [] as unknown as Converters;

converters.any = (V: unknown) => {
  return V;
};

converters.boolean = function (val: unknown) {
  return !!val;
};

converters.byte = createIntegerConversion(8, { unsigned: false });
converters.octet = createIntegerConversion(8, { unsigned: true });

converters.short = createIntegerConversion(16, { unsigned: false });
converters["unsigned short"] = createIntegerConversion(16, {
  unsigned: true,
});
converters["unsigned short?"] = createNullableConverter(
  converters["unsigned short"],
);

converters.long = createIntegerConversion(32, { unsigned: false });
converters["unsigned long"] = createIntegerConversion(32, { unsigned: true });
converters["unsigned long?"] = createNullableConverter(
  converters["unsigned long"],
);

converters["long long"] = createLongLongConversion(64, { unsigned: false });
converters["unsigned long long"] = createLongLongConversion(64, {
  unsigned: true,
});

converters.float = (
  V: unknown,
  prefix: string | undefined,
  context: string | undefined,
  _opts?: ConverterOptions,
) => {
  const x = toNumber(V);

  if (!NumberIsFinite(x)) {
    throw makeException(
      TypeError,
      "is not a finite floating-point value",
      prefix,
      context,
    );
  }

  if (ObjectIs(x, -0)) {
    return x;
  }

  const y = MathFround(x);

  if (!NumberIsFinite(y)) {
    throw makeException(
      TypeError,
      "is outside the range of a single-precision floating-point value",
      prefix,
      context,
    );
  }

  return y;
};

converters["unrestricted float"] = (
  V: unknown,
  _prefix: string | undefined,
  _context: string | undefined,
  _opts?: ConverterOptions,
) => {
  const x = toNumber(V);

  if (NumberIsNaN(x)) {
    return x;
  }

  if (ObjectIs(x, -0)) {
    return x;
  }

  return MathFround(x);
};

converters.double = (
  V: unknown,
  prefix: string | undefined,
  context: string | undefined,
  _opts?: ConverterOptions,
) => {
  const x = toNumber(V);

  if (!NumberIsFinite(x)) {
    throw makeException(
      TypeError,
      "is not a finite floating-point value",
      prefix,
      context,
    );
  }

  return x;
};

converters["unrestricted double"] = (
  V: unknown,
  _prefix: string | undefined,
  _context: string | undefined,
  _opts?: ConverterOptions,
) => {
  const x = toNumber(V);

  return x;
};

converters["unrestricted double?"] = createNullableConverter(
  converters["unrestricted double"],
);

converters.DOMString = function (
  V: unknown,
  _prefix: string | undefined,
  _context: string | undefined,
  opts?: ConverterOptions,
) {
  if (typeof V === "string") {
    return V;
  } else if (V === null && opts && opts.treatNullAsEmptyString) {
    return "";
  } else if (typeof V === "symbol") {
    // V8's `String(sym)` returns the symbol description rather than throwing,
    // so we throw explicitly to match Node and other WHATWG-conformant
    // runtimes, which use V8's native "Cannot convert a Symbol value to a
    // string" message (raised by ToPrimitive on Symbols).
    throw new TypeError("Cannot convert a Symbol value to a string");
  }

  return String(V);
};

function isByteString(input: string) {
  for (let i = 0; i < input.length; i++) {
    if (StringPrototypeCharCodeAt(input, i) > 255) {
      // If a character code is greater than 255, it means the string is not a byte string.
      return false;
    }
  }
  return true;
}

converters.ByteString = (
  V: unknown,
  prefix: string | undefined,
  context: string | undefined,
  opts?: ConverterOptions,
) => {
  const x = converters.DOMString(V, prefix, context, opts);
  if (!isByteString(x)) {
    throw makeException(
      TypeError,
      "is not a valid ByteString",
      prefix,
      context,
    );
  }
  return x;
};

converters.USVString = (
  V: unknown,
  prefix: string | undefined,
  context: string | undefined,
  opts?: ConverterOptions,
) => {
  const S = converters.DOMString(V, prefix, context, opts);
  return StringPrototypeToWellFormed(S);
};

converters.object = (
  V: unknown,
  prefix: string | undefined,
  context: string | undefined,
  _opts?: ConverterOptions,
) => {
  if (type(V) !== "Object") {
    throw makeException(TypeError, "is not an object", prefix, context);
  }

  return V as object;
};

// Not exported, but used in Function and VoidFunction.

// Neither Function nor VoidFunction is defined with [TreatNonObjectAsNull], so
// handling for that is omitted.
function convertCallbackFunction(
  V: unknown,
  prefix: string | undefined,
  context: string | undefined,
  _opts?: ConverterOptions,
) {
  if (typeof V !== "function") {
    throw makeException(TypeError, "is not a function", prefix, context);
  }
  return V as CallbackFunction;
}

converters.ArrayBuffer = (
  V: unknown,
  prefix: string | undefined = undefined,
  context: string | undefined = undefined,
  opts: ConverterOptions = EMPTY_OPTS,
) => {
  if (!isArrayBuffer(V)) {
    if (opts.allowShared && !isSharedArrayBuffer(V)) {
      throw makeException(
        TypeError,
        "is not an ArrayBuffer or SharedArrayBuffer",
        prefix,
        context,
      );
    }
    throw makeException(TypeError, "is not an ArrayBuffer", prefix, context);
  }

  return V;
};

converters.DataView = (
  V: unknown,
  prefix: string | undefined = undefined,
  context: string | undefined = undefined,
  opts: ConverterOptions = EMPTY_OPTS,
) => {
  if (!isDataView(V)) {
    throw makeException(TypeError, "is not a DataView", prefix, context);
  }

  if (
    !opts.allowShared &&
    isSharedArrayBuffer(DataViewPrototypeGetBuffer(V as DataView))
  ) {
    throw makeException(
      TypeError,
      "is backed by a SharedArrayBuffer, which is not allowed",
      prefix,
      context,
    );
  }

  return V;
};

ArrayPrototypeForEach(
  [
    Int8Array,
    Int16Array,
    Int32Array,
    Uint8Array,
    Uint16Array,
    Uint32Array,
    Uint8ClampedArray,
    // TODO(petamoriken): add Float16Array converter
    // Float16Array,
    Float32Array,
    Float64Array,
  ],
  (func) => {
    const name = func.name;
    const article = RegExpPrototypeTest(new SafeRegExp(/^[AEIOU]/), name)
      ? "an"
      : "a";
    // The typed-array names are dynamic keys, so the registry is indexed untyped here.
    (converters as unknown as Record<string, Converter>)[name] = (
      V: unknown,
      prefix: string | undefined = undefined,
      context: string | undefined = undefined,
      opts: ConverterOptions = EMPTY_OPTS,
    ) => {
      if (TypedArrayPrototypeGetSymbolToStringTag(V) !== name) {
        throw makeException(
          TypeError,
          `is not ${article} ${name} object`,
          prefix,
          context,
        );
      }
      if (
        !opts.allowShared &&
        isSharedArrayBuffer(TypedArrayPrototypeGetBuffer(V as Uint8Array))
      ) {
        throw makeException(
          TypeError,
          "is a view on a SharedArrayBuffer, which is not allowed",
          prefix,
          context,
        );
      }

      return V;
    };
  },
);

// Common definitions

converters.ArrayBufferView = (
  V: unknown,
  prefix: string | undefined = undefined,
  context: string | undefined = undefined,
  opts: ConverterOptions = EMPTY_OPTS,
) => {
  if (!ArrayBufferIsView(V)) {
    throw makeException(
      TypeError,
      "is not a view on an ArrayBuffer or SharedArrayBuffer",
      prefix,
      context,
      "ERR_INVALID_ARG_TYPE",
    );
  }
  let buffer: ArrayBufferLike;
  if (isTypedArray(V)) {
    buffer = TypedArrayPrototypeGetBuffer(V as Uint8Array);
  } else {
    buffer = DataViewPrototypeGetBuffer(V as DataView);
  }
  if (!opts.allowShared && isSharedArrayBuffer(buffer)) {
    throw makeException(
      TypeError,
      "is a view on a SharedArrayBuffer, which is not allowed",
      prefix,
      context,
    );
  }

  return V;
};

converters.BufferSource = (
  V: unknown,
  prefix: string | undefined = undefined,
  context: string | undefined = undefined,
  opts: ConverterOptions = EMPTY_OPTS,
) => {
  if (ArrayBufferIsView(V)) {
    let buffer: ArrayBufferLike;
    if (isTypedArray(V)) {
      buffer = TypedArrayPrototypeGetBuffer(V as Uint8Array);
    } else {
      buffer = DataViewPrototypeGetBuffer(V as DataView);
    }
    if (!opts.allowShared && isSharedArrayBuffer(buffer)) {
      throw makeException(
        TypeError,
        "is a view on a SharedArrayBuffer, which is not allowed",
        prefix,
        context,
      );
    }

    return V as ArrayBufferView;
  }

  if (!opts.allowShared && !isArrayBuffer(V)) {
    throw makeException(
      TypeError,
      "is not an ArrayBuffer or a view on one",
      prefix,
      context,
      "ERR_INVALID_ARG_TYPE",
    );
  }
  if (opts.allowShared && !isSharedArrayBuffer(V) && !isArrayBuffer(V)) {
    throw makeException(
      TypeError,
      "is not an ArrayBuffer, SharedArrayBuffer, or a view on one",
      prefix,
      context,
      "ERR_INVALID_ARG_TYPE",
    );
  }

  return V as ArrayBuffer;
};

converters.DOMTimeStamp = converters["unsigned long long"];
converters.DOMHighResTimeStamp = converters["double"];

converters.Function = convertCallbackFunction;

converters.VoidFunction = convertCallbackFunction;

converters["UVString?"] = createNullableConverter(converters.USVString);
converters["sequence<double>"] = createSequenceConverter(converters.double);
converters["sequence<unrestricted double>"] = createSequenceConverter(
  converters["unrestricted double"],
);
converters["sequence<object>"] = createSequenceConverter(converters.object);
converters["Promise<undefined>"] = createPromiseConverter(() => undefined);

converters["sequence<ByteString>"] = createSequenceConverter(
  converters.ByteString,
);
converters["sequence<sequence<ByteString>>"] = createSequenceConverter(
  converters["sequence<ByteString>"],
);
converters["record<ByteString, ByteString>"] = createRecordConverter(
  converters.ByteString,
  converters.ByteString,
);

converters["sequence<USVString>"] = createSequenceConverter(
  converters.USVString,
);
converters["sequence<sequence<USVString>>"] = createSequenceConverter(
  converters["sequence<USVString>"],
);
converters["record<USVString, USVString>"] = createRecordConverter(
  converters.USVString,
  converters.USVString,
);

converters["sequence<DOMString>"] = createSequenceConverter(
  converters.DOMString,
);

function requiredArguments(
  length: number,
  required: number,
  prefix: string | undefined,
  argNames?: string[],
) {
  if (length < required) {
    if (argNames !== undefined) {
      // Node-compatible error: ERR_MISSING_ARGS with a message that names the
      // required arguments, e.g. `The "name" and "value" arguments must be
      // specified`.
      let formatted;
      const n = argNames.length;
      if (n === 1) {
        formatted = `"${argNames[0]}"`;
      } else if (n === 2) {
        formatted = `"${argNames[0]}" and "${argNames[1]}"`;
      } else {
        let joined = "";
        for (let i = 0; i < n - 1; i++) {
          joined += `"${argNames[i]}", `;
        }
        formatted = `${joined}and "${argNames[n - 1]}"`;
      }
      const err: TypeError & { code?: string } = new TypeError(
        `The ${formatted} argument${n === 1 ? "" : "s"} must be specified`,
      );
      err.code = "ERR_MISSING_ARGS";
      throw err;
    }
    const errMsg = `${prefix ? prefix + ": " : ""}${required} argument${
      required === 1 ? "" : "s"
    } required, but only ${length} present`;
    const err: TypeError & { code?: string } = new TypeError(errMsg);
    err.code = "ERR_MISSING_ARGS";
    throw err;
  }
}

function createDictionaryConverter<T = Record<string, unknown>>(
  name: string,
  ...dictionaries: DictionaryMember[][]
): Converter<T> {
  let hasRequiredKey = false;
  const allMembers: DictionaryMember[] = [];
  for (let i = 0; i < dictionaries.length; ++i) {
    const members = dictionaries[i]!;
    for (let j = 0; j < members.length; ++j) {
      const member = members[j]!;
      if (member.required) {
        hasRequiredKey = true;
      }
      ArrayPrototypePush(allMembers, member);
    }
  }
  ArrayPrototypeSort(allMembers, (a, b) => {
    if (a.key == b.key) {
      return 0;
    }
    return a.key < b.key ? -1 : 1;
  });

  const defaultValues: Record<PropertyKey, unknown> = { __proto__: null };
  // Parallel arrays of pre-resolved primitive defaults so that the
  // `V === undefined || V === null` fast path can skip the spec-shaped
  // `ObjectAssign(dict, defaultValues)` -- which has to walk enumerable
  // own properties and invoke any getter on each call -- and instead just
  // iterate two flat arrays. A null `nonPrimitiveDefaults` means every
  // dict member with a default has a primitive default (the common shape
  // for almost every WebIDL dictionary in this codebase), which lets us
  // skip the `defaultValues` getter machinery entirely on undefined input.
  const primitiveDefaultKeys: string[] = [];
  const primitiveDefaultValues: unknown[] = [];
  let nonPrimitiveDefaults: string[] | null = null;
  for (let i = 0; i < allMembers.length; ++i) {
    const member = allMembers[i]!;
    if (ReflectHas(member, "defaultValue")) {
      const idlMemberValue = member.defaultValue;
      const imvType = typeof idlMemberValue;
      // Copy by value types (including null) can be directly assigned. Copy
      // by reference types need a fresh instance per call, so they go on the
      // ObjectAssign-via-getter slow path below.
      if (
        idlMemberValue === null ||
        imvType === "number" ||
        imvType === "boolean" ||
        imvType === "string" ||
        imvType === "bigint" ||
        imvType === "undefined"
      ) {
        // The upstream code passes `{}` as `prefix` here; keep it as is.
        const v = member.converter(idlMemberValue, {} as never);
        defaultValues[member.key] = v;
        ArrayPrototypePush(primitiveDefaultKeys, member.key);
        ArrayPrototypePush(primitiveDefaultValues, v);
      } else {
        ObjectDefineProperty(defaultValues, member.key, {
          __proto__: null,
          get() {
            return member.converter(
              idlMemberValue,
              member.defaultValue as never,
            );
          },
          enumerable: true,
        });
        if (nonPrimitiveDefaults === null) nonPrimitiveDefaults = [];
        ArrayPrototypePush(nonPrimitiveDefaults, member.key);
      }
    }
  }

  // Pre-compute context strings for each member (avoids allocation in hot path)
  const memberContexts: string[] = [];
  for (let i = 0; i < allMembers.length; ++i) {
    memberContexts[i] = `'${allMembers[i]!.key}' of '${name}'`;
  }

  return function (
    V: unknown,
    prefix: string | undefined,
    context: string | undefined,
    opts?: ConverterOptions,
  ) {
    if (V === undefined || V === null) {
      if (hasRequiredKey) {
        const err = makeException(
          TypeError,
          "can not be converted to a dictionary",
          prefix,
          context,
        );
        err.code = "ERR_INVALID_ARG_TYPE";
        throw err;
      }
      const idlDict: Record<PropertyKey, unknown> = { __proto__: null };
      // Fast path: copy primitive defaults via explicit loop (faster than
      // ObjectAssign over a __proto__: null source). For non-primitive
      // defaults the getter on `defaultValues` still needs to fire to
      // re-create the by-reference value, so fall back through ObjectAssign
      // when any are present.
      if (nonPrimitiveDefaults === null) {
        for (let i = 0; i < primitiveDefaultKeys.length; ++i) {
          idlDict[primitiveDefaultKeys[i]!] = primitiveDefaultValues[i];
        }
      } else {
        ObjectAssign(idlDict, defaultValues);
      }
      return idlDict as T;
    }

    if (typeof V !== "object" && typeof V !== "function") {
      const err = makeException(
        TypeError,
        "can not be converted to a dictionary",
        prefix,
        context,
      );
      err.code = "ERR_INVALID_ARG_TYPE";
      throw err;
    }

    const idlDict: Record<PropertyKey, unknown> = { __proto__: null };
    for (let i = 0; i < allMembers.length; ++i) {
      const member = allMembers[i]!;
      const key = member.key;
      const esMemberValue = (V as Record<PropertyKey, unknown>)[key];

      if (esMemberValue !== undefined) {
        const memberContext = context
          ? memberContexts[i] + ` (${context})`
          : memberContexts[i];
        idlDict[key] = member.converter(
          esMemberValue,
          prefix,
          memberContext,
          opts,
        );
      } else if (member.required) {
        throw makeException(
          TypeError,
          `can not be converted to '${name}' because '${key}' is required in '${name}'`,
          prefix,
          context,
        );
      } else if (ReflectHas(defaultValues, key)) {
        idlDict[key] = defaultValues[key];
      }
    }

    return idlDict as T;
  };
}

// https://heycam.github.io/webidl/#es-enumeration
function createEnumConverter<const Member extends string>(
  name: string,
  values: readonly Member[],
): Converter<Member> {
  const E = new SafeSet<string>(values);

  return function (
    V: unknown,
    prefix: string | undefined = undefined,
    _context: string | undefined = undefined,
    _opts: ConverterOptions = EMPTY_OPTS,
  ) {
    const S = String(V);

    if (!E.has(S)) {
      const err: TypeError & { code?: string } = new TypeError(
        `${
          prefix ? prefix + ": " : ""
        }The provided value '${S}' is not a valid enum value of type ${name}`,
      );
      // Node attaches ERR_INVALID_ARG_VALUE to enum-validation TypeErrors.
      err.code = "ERR_INVALID_ARG_VALUE";
      throw err;
    }

    return S as Member;
  };
}

function createNullableConverter<T>(
  converter: Converter<T>,
): Converter<T | null> {
  return (
    V: unknown,
    prefix: string | undefined = undefined,
    context: string | undefined = undefined,
    opts: ConverterOptions = EMPTY_OPTS,
  ) => {
    // FIXME: If Type(V) is not Object, and the conversion to an IDL value is
    // being performed due to V being assigned to an attribute whose type is a
    // nullable callback function that is annotated with
    // [LegacyTreatNonObjectAsNull], then return the IDL nullable type T?
    // value null.

    if (V === null || V === undefined) return null;
    return converter(V, prefix, context, opts);
  };
}

// https://heycam.github.io/webidl/#es-sequence
function createSequenceConverter<T>(converter: Converter<T>): Converter<T[]> {
  return function (
    V: unknown,
    prefix: string | undefined = undefined,
    context: string | undefined = undefined,
    opts: ConverterOptions = EMPTY_OPTS,
  ) {
    if (type(V) !== "Object") {
      throw makeException(
        TypeError,
        "can not be converted to sequence.",
        prefix,
        context,
      );
    }
    const iter = (
      V as Record<symbol, (() => IteratorLike) | undefined> | null | undefined
    )?.[SymbolIterator]?.();
    if (iter === undefined) {
      throw makeException(
        TypeError,
        "can not be converted to sequence.",
        prefix,
        context,
      );
    }
    const array: unknown[] = [];
    // Read `next` once, like the spec's GetIteratorDirect.
    const next = iter.next;
    while (true) {
      const res =
        next === undefined ? undefined : FunctionPrototypeCall(next, iter);
      if (res === undefined) {
        throw makeException(
          TypeError,
          "can not be converted to sequence.",
          prefix,
          context,
        );
      }
      if (res.done === true) break;
      const val = converter(
        res.value,
        prefix,
        `${context}, index ${array.length}`,
        opts,
      );
      ArrayPrototypePush(array, val);
    }
    return array as T[];
  };
}

// https://tc39.es/ecma262/#sec-getmethod
function getMethod(V: unknown, P: PropertyKey) {
  const func = (V as Record<PropertyKey, unknown>)[P];
  if (func === undefined || func === null) {
    return undefined;
  }
  if (typeof func !== "function") {
    // Match engine-style key formatting: Symbol(aaa), not the bare description.
    const name = typeof P === "symbol" ? SymbolPrototypeToString(P) : P;
    throw new TypeError(`${name} is not a function`);
  }
  return func;
}

// Whether V is convertible to an IDL async_sequence (has a usable
// @@asyncIterator or @@iterator method). Uses GetMethod, so non-callable
// methods throw TypeError (same as conversion / union matching).
function isAsyncSequence(obj: unknown) {
  if (type(obj) !== "Object") {
    return false;
  }
  if (getMethod(obj, SymbolAsyncIterator) !== undefined) {
    return true;
  }
  return getMethod(obj, SymbolIterator) !== undefined;
}

// https://tc39.es/ecma262/#sec-createasyncfromsynciterator
// Manual %AsyncFromSyncIteratorPrototype% so we never go through yield* /
// user-visible @@iterator lookup (primordials-safe).
function createAsyncFromSyncIterator(syncIterator: SyncIteratorLike) {
  // Capture [[NextMethod]] as in GetIteratorDirect / Iterator Record.
  const nextMethod = syncIterator.next;
  return {
    async next() {
      // IteratorNext(syncIteratorRecord) - sync call, may throw.
      const iterResult = FunctionPrototypeCall(nextMethod, syncIterator);
      if (type(iterResult) !== "Object") {
        throw new TypeError("The iterator.next() method must return an object");
      }
      if (iterResult.done) {
        return { done: true, value: undefined };
      }
      // AsyncFromSyncIteratorContinuation awaits the yielded value so that
      // sync sources of promises (e.g. arrays of Promises) unwrap.
      return {
        done: false,
        value: await iterResult.value,
      };
    },
    async return(reason: unknown) {
      const returnMethod = getMethod(syncIterator, "return");
      if (returnMethod === undefined) {
        return { done: true, value: undefined };
      }
      const returnResult = await FunctionPrototypeCall(
        returnMethod,
        syncIterator,
        reason,
      );
      if (type(returnResult) !== "Object") {
        throw new TypeError(
          "The iterator.return() method must return an object",
        );
      }
      return { done: true, value: undefined };
    },
    [SymbolAsyncIterator]() {
      return this;
    },
  };
}

const AsyncSequence = Symbol("[[asyncSequence]]");

// https://webidl.spec.whatwg.org/#js-async-iterable
// https://webidl.spec.whatwg.org/#async-sequence-open
/** What `createAsyncSequenceConverter` converts to: call `open()` (or iterate it) to get the iterator. */
interface AsyncSequenceValue {
  open(openContext?: string): {
    next(): Promise<IteratorResult<unknown>>;
    return(reason?: unknown): Promise<undefined>;
    [key: symbol]: unknown;
  };
  [key: symbol]: unknown;
}

function createAsyncSequenceConverter(
  converter: Converter,
): Converter<AsyncSequenceValue> {
  return function (
    V: unknown,
    prefix: string | undefined = undefined,
    context: string | undefined = undefined,
    opts: ConverterOptions = EMPTY_OPTS,
  ) {
    // 1. If V is not an Object, then throw a TypeError.
    if (type(V) !== "Object") {
      throw makeException(
        TypeError,
        "can not be converted to async sequence.",
        prefix,
        context,
      );
    }

    // 2. Let method be ? GetMethod(V, %Symbol.asyncIterator%).
    let method = getMethod(V, SymbolAsyncIterator);
    // 3-4. Fall back to sync iterator, or return async sequence value.
    let sequenceType = "async";
    if (method === undefined) {
      method = getMethod(V, SymbolIterator);
      if (method === undefined) {
        throw makeException(
          TypeError,
          "can not be converted to async sequence.",
          prefix,
          context,
        );
      }
      sequenceType = "sync";
    }

    return {
      // Fields used by extractBody / callers.
      value: V,
      object: V,
      method,
      type: sequenceType,
      [AsyncSequence]: AsyncSequence,
      // https://webidl.spec.whatwg.org/#async-sequence-open
      open(openContext = context) {
        // 1. Let iterator be ? GetIteratorFromMethod(object, method).
        const iter = FunctionPrototypeCall(method, V);
        if (type(iter) !== "Object") {
          throw new TypeError(
            `${openContext} could not be iterated because iterator method did not return object, but ${type(
              iter,
            )}.`,
          );
        }

        // 2. If type is "sync", set iterator to CreateAsyncFromSyncIterator(iterator).
        const asyncIterator =
          sequenceType === "sync" ? createAsyncFromSyncIterator(iter) : iter;

        // Capture nextMethod per Iterator Record semantics.
        const nextMethod = asyncIterator.next;

        return {
          // https://webidl.spec.whatwg.org/#async-iterator-get-next-value
          // Exposed as an async iterator protocol shape for callers.
          async next() {
            const iterResult = await FunctionPrototypeCall(
              nextMethod,
              asyncIterator,
            );
            if (type(iterResult) !== "Object") {
              throw new TypeError(
                `${openContext} failed to iterate next value because the next() method did not return an object, but ${type(
                  iterResult,
                )}.`,
              );
            }

            if (iterResult.done) {
              return { done: true, value: undefined };
            }

            const iterValue = converter(
              iterResult.value,
              `${openContext} failed to iterate next value`,
              "The value returned from the next() method",
              opts,
            );

            return { done: false, value: iterValue };
          },
          // https://webidl.spec.whatwg.org/#async-iterator-close
          async return(reason: unknown) {
            const returnMethod = getMethod(asyncIterator, "return");
            if (returnMethod === undefined) {
              return undefined;
            }

            const returnPromiseResult = await FunctionPrototypeCall(
              returnMethod,
              asyncIterator,
              reason,
            );
            if (type(returnPromiseResult) !== "Object") {
              throw new TypeError(
                `${openContext} failed to close iterator because the return() method did not return an object, but ${type(
                  returnPromiseResult,
                )}.`,
              );
            }

            return undefined;
          },
          [SymbolAsyncIterator]() {
            return this;
          },
        };
      },
      // Allow for-await-of over the converted async sequence directly.
      [SymbolAsyncIterator]() {
        return this.open(context);
      },
    };
  };
}

// A callback function value, as converted by `converters.Function`.
type CallbackFunction = (...args: never[]) => unknown;

type Pair = Record<PropertyKey, unknown>;

// The state of an iterator made by mixinPairIterable.
interface PairIteratorInternal {
  target: Record<PropertyKey, Pair[]>;
  kind: string;
  index: number;
}

// A synchronous iterator, as wrapped by createAsyncFromSyncIterator.
interface SyncIteratorLike {
  next: () => { done?: unknown; value?: unknown };
}

// What the sequence conversion needs of an iterator.
interface IteratorLike {
  next?: (() => { done?: unknown; value?: unknown } | undefined) | undefined;
}

function createRecordConverter<K extends PropertyKey, V>(
  keyConverter: Converter<K>,
  valueConverter: Converter<V>,
): Converter<Record<K, V>> {
  return (
    V: unknown,
    prefix: string | undefined,
    context: string | undefined,
    opts?: ConverterOptions,
  ) => {
    if (type(V) !== "Object") {
      throw makeException(
        TypeError,
        "can not be converted to dictionary",
        prefix,
        context,
      );
    }
    const result: Record<PropertyKey, unknown> = { __proto__: null };
    // Fast path for common case (not a Proxy)
    if (!core.isProxy(V)) {
      const object = V as Record<string, unknown>;
      for (const key in object) {
        if (!ObjectHasOwn(object, key)) {
          continue;
        }
        const typedKey = keyConverter(key, prefix, context, opts);
        const value = object[key];
        const typedValue = valueConverter(value, prefix, context, opts);
        result[typedKey] = typedValue;
      }
      return result as Record<K, V>;
    }
    // Slow path if Proxy (e.g: in WPT tests)
    const keys = ReflectOwnKeys(V);
    for (let i = 0; i < keys.length; ++i) {
      const key = keys[i]!;
      const desc = ObjectGetOwnPropertyDescriptor(V, key);
      if (desc !== undefined && desc.enumerable === true) {
        const typedKey = keyConverter(key, prefix, context, opts);
        const value = (V as Record<PropertyKey, unknown>)[key];
        const typedValue = valueConverter(value, prefix, context, opts);
        result[typedKey] = typedValue;
      }
    }
    return result as Record<K, V>;
  };
}

function createPromiseConverter<T>(
  converter: Converter<T>,
): Converter<Promise<T>> {
  return (
    V: unknown,
    prefix: string | undefined,
    context: string | undefined,
    opts?: ConverterOptions,
  ) =>
    // should be able to handle thenables
    // see: https://github.com/web-platform-tests/wpt/blob/a31d3ba53a79412793642366f3816c9a63f0cf57/streams/writable-streams/close.any.js#L207
    (typeof (V as { then?: unknown } | null | undefined)?.then === "function"
      ? PromisePrototypeThen(PromiseResolve(V), (V) =>
          converter(V, prefix, context, opts),
        )
      : PromiseResolve(converter(V, prefix, context, opts))) as Promise<T>;
}

function invokeCallbackFunction<T>(
  callable: (this: unknown, ...args: never[]) => unknown,
  args: unknown[],
  thisArg: unknown,
  returnValueConverter: Converter<T>,
  prefix: string | undefined,
  returnsPromise?: boolean,
): T {
  try {
    // Route through core.invokeUserCallback so that a microtask
    // checkpoint runs after the Web IDL callback returns when no
    // other user code is on the stack (denoland/deno#11731). This
    // covers all stream underlying-source/sink/size algorithms,
    // queueing-strategy callbacks, and any other Web IDL callback
    // entry point without requiring each call site to be updated.
    const rv = core.invokeUserCallback(callable, thisArg, args as never[]);
    return returnValueConverter(rv, prefix, "return value");
  } catch (err) {
    if (returnsPromise === true) {
      // The caller declared a promise-returning callback, so `T` is a promise type.
      return PromiseReject(err) as unknown as T;
    }
    throw err;
  }
}

// `Symbol` comes from primordials, so TypeScript does not make the result a
// unique symbol by itself; the brand is used as a computed property key.
declare const brandSymbol: unique symbol;
const brand: typeof brandSymbol = Symbol(
  "[[webidl.brand]]",
) as typeof brandSymbol;

/** Options a caller can pass down to a converter (`[Clamp]`, `[EnforceRange]`, `[AllowShared]`, ...). */
interface ConverterOptions {
  clamp?: boolean;
  enforceRange?: boolean;
  allowShared?: boolean;
  treatNullAsEmptyString?: boolean;
  [key: string]: unknown;
}

/** A WebIDL conversion of an ECMAScript value to the IDL type `T`. */
type Converter<T = unknown> = (
  V: unknown,
  prefix?: string,
  context?: string,
  opts?: ConverterOptions,
) => T;

interface DictionaryMember {
  key: string;
  converter: Converter;
  required?: boolean;
  defaultValue?: unknown;
}

function createInterfaceConverter<T extends object = object>(
  name: string,
  prototype: object,
): Converter<T> {
  return (
    V: unknown,
    prefix: string | undefined,
    context: string | undefined,
    _opts?: ConverterOptions,
  ) => {
    if (
      !ObjectPrototypeIsPrototypeOf(prototype, V as object) ||
      (V as { [brand]?: unknown })[brand] !== brand
    ) {
      throw makeException(TypeError, `is not of type ${name}`, prefix, context);
    }
    return V as T;
  };
}

// TODO(lucacasonato): have the user pass in the prototype, and not the type.
function createBranded(Type: { prototype: object }) {
  const t = ObjectCreate(Type.prototype);
  t[brand] = brand;
  return t;
}

function assertBranded(
  self: unknown,
  prototype: object,
  interfaceName?: string,
) {
  if (
    !ObjectPrototypeIsPrototypeOf(prototype, self as object) ||
    (self as { [brand]?: unknown })[brand] !== brand
  ) {
    const message =
      interfaceName === undefined
        ? "Illegal invocation"
        : `Value of "this" must be of type ${interfaceName}`;
    const err: TypeError & { code?: string } = new TypeError(message);
    err.code = "ERR_INVALID_THIS";
    throw err;
  }
}

function illegalConstructor() {
  const err: TypeError & { code?: string } = new TypeError(
    "Illegal constructor",
  );
  // Match Node's convention of attaching `code: 'ERR_ILLEGAL_CONSTRUCTOR'`
  // to TypeErrors thrown when end-user code attempts to construct a Web
  // Platform interface that disallows direct construction (parallel to
  // the `ERR_INVALID_THIS` code on `assertBranded` failures).
  err.code = "ERR_ILLEGAL_CONSTRUCTOR";
  throw err;
}

function define(target: object, source: object) {
  const keys = ReflectOwnKeys(source);
  for (let i = 0; i < keys.length; ++i) {
    const key = keys[i]!;
    const descriptor = ReflectGetOwnPropertyDescriptor(source, key);
    if (descriptor === undefined) {
      continue;
    }
    if (
      !ReflectDefineProperty(target, key, { __proto__: null, ...descriptor })
    ) {
      throw new TypeError(`Cannot redefine property: ${String(key)}`);
    }
  }
}

const _iteratorInternal = Symbol("iterator internal");

const globalIteratorPrototype = ObjectGetPrototypeOf(ArrayIteratorPrototype);

function mixinPairIterable(
  name: string,
  prototype: { prototype: object },
  dataSymbol: PropertyKey,
  keyKey: PropertyKey,
  valueKey: PropertyKey,
) {
  const iteratorPrototype = ObjectCreate(globalIteratorPrototype, {
    [SymbolToStringTag]: {
      __proto__: null,
      configurable: true,
      value: `${name} Iterator`,
    },
  });
  define(iteratorPrototype, {
    next(this: unknown) {
      const internal =
        this == null
          ? undefined
          : (this as Record<symbol, PairIteratorInternal | undefined>)[
              _iteratorInternal
            ];
      if (!internal) {
        const err: TypeError & { code?: string } = new TypeError(
          `Value of "this" must be of type ${name}Iterator`,
        );
        err.code = "ERR_INVALID_THIS";
        throw err;
      }
      const { target, kind, index } = internal;
      const values = target[dataSymbol]!;
      const len = values.length;
      if (index >= len) {
        return { value: undefined, done: true };
      }
      const pair = values[index]!;
      internal.index = index + 1;
      let result;
      switch (kind) {
        case "key":
          result = pair[keyKey];
          break;
        case "value":
          result = pair[valueKey];
          break;
        case "key+value":
          result = [pair[keyKey], pair[valueKey]];
          break;
      }
      return { value: result, done: false };
    },
    // Node-compatible inspector output (e.g. `URLSearchParams Iterator { 'a',
    // 'b' }`). Picked up by Deno's `util.inspect` via the privateCustomInspect
    // path so `node:util.inspect` returns the same shape.
    [SymbolFor("Deno.privateCustomInspect")](
      this: unknown,
      inspect: (value: unknown, options: unknown) => string,
      inspectOptions: { breakLength?: unknown } | null | undefined,
    ) {
      const internal =
        this == null
          ? undefined
          : (this as Record<symbol, PairIteratorInternal | undefined>)[
              _iteratorInternal
            ];
      const label = `${name} Iterator`;
      if (!internal) return `${label} {}`;
      const { target, kind, index } = internal;
      const values = target[dataSymbol]!;
      const remaining = ArrayPrototypeSlice(values, index);
      const items = ArrayPrototypeMap(remaining, (pair) => {
        if (kind === "key") return inspect(pair[keyKey], inspectOptions);
        if (kind === "value") return inspect(pair[valueKey], inspectOptions);
        return inspect([pair[keyKey], pair[valueKey]], inspectOptions);
      });
      if (items.length === 0) return `${label} {  }`;
      const inlined = ArrayPrototypeJoin(items, ", ");
      const breakLength = inspectOptions?.breakLength;
      const oneLine = `${label} { ${inlined} }`;
      if (typeof breakLength === "number" && oneLine.length > breakLength) {
        return `${label} {\n  ${ArrayPrototypeJoin(items, ",\n  ")} }`;
      }
      return oneLine;
    },
  });
  function createDefaultIterator(target: unknown, kind: string) {
    const iterator = ObjectCreate(iteratorPrototype);
    ObjectDefineProperty(iterator, _iteratorInternal, {
      __proto__: null,
      value: { target, kind, index: 0 },
      configurable: true,
    });
    return iterator;
  }

  // Use object method shorthand so that the resulting functions have no own
  // `prototype` property, matching Node's URLSearchParams.prototype methods
  // (Node uses class methods which behave the same way). Regular function
  // declarations would expose a `prototype` property which causes
  // `Object.hasOwn(value, "prototype")` checks in Node tests to fail.
  const methods = {
    entries() {
      assertBranded(this, prototype.prototype, name);
      return createDefaultIterator(this, "key+value");
    },
    keys() {
      assertBranded(this, prototype.prototype, name);
      return createDefaultIterator(this, "key");
    },
    values() {
      assertBranded(this, prototype.prototype, name);
      return createDefaultIterator(this, "value");
    },
    forEach(
      this: Record<PropertyKey, Pair[]>,
      idlCallback: unknown,
      thisArg: unknown = undefined,
    ) {
      assertBranded(this, prototype.prototype, name);
      // Match Node: a missing/non-function callback throws
      // `TypeError [ERR_INVALID_ARG_TYPE]` rather than a generic
      // `ERR_MISSING_ARGS` / "Function failed to convert" error.
      if (typeof idlCallback !== "function") {
        const err: TypeError & { code?: string } = new TypeError(
          `The "callback" argument must be of type function. Received ${
            idlCallback === null
              ? "null"
              : idlCallback === undefined
                ? "undefined"
                : typeof idlCallback
          }`,
        );
        err.code = "ERR_INVALID_ARG_TYPE";
        throw err;
      }
      // Bind explicitly to `thisArg` (undefined by default). WebIDL forEach
      // should pass through the caller-provided `this`, not default to
      // `globalThis`, and Node's test suite asserts the callback's `this`
      // is `undefined` when no `thisArg` is given.
      const callback = FunctionPrototypeBind(
        idlCallback as (...args: unknown[]) => unknown,
        thisArg,
      );
      const pairs = this[dataSymbol]!;
      for (let i = 0; i < pairs.length; i++) {
        const entry = pairs[i]!;
        callback(entry[valueKey], entry[keyKey], this);
      }
    },
  };

  const properties = {
    entries: {
      __proto__: null,
      value: methods.entries,
      writable: true,
      enumerable: true,
      configurable: true,
    },
    [SymbolIterator]: {
      __proto__: null,
      value: methods.entries,
      writable: true,
      enumerable: false,
      configurable: true,
    },
    keys: {
      __proto__: null,
      value: methods.keys,
      writable: true,
      enumerable: true,
      configurable: true,
    },
    values: {
      __proto__: null,
      value: methods.values,
      writable: true,
      enumerable: true,
      configurable: true,
    },
    forEach: {
      __proto__: null,
      value: methods.forEach,
      writable: true,
      enumerable: true,
      configurable: true,
    },
  };
  return ObjectDefineProperties(prototype.prototype, properties);
}

function configureInterface(interface_: {
  readonly prototype: object;
  readonly name: string;
}) {
  configureProperties(interface_);
  configureProperties(interface_.prototype);
  ObjectDefineProperty(interface_.prototype, SymbolToStringTag, {
    __proto__: null,
    value: interface_.name,
    enumerable: false,
    configurable: true,
    writable: false,
  });
}

function configureProperties(obj: object) {
  const descriptors = ObjectGetOwnPropertyDescriptors(obj);
  for (const key in descriptors) {
    if (!ObjectHasOwn(descriptors, key)) {
      continue;
    }
    if (key === "constructor") continue;
    if (key === "prototype") continue;
    const descriptor = descriptors[key]!;
    if (
      ReflectHas(descriptor, "value") &&
      typeof descriptor.value === "function"
    ) {
      ObjectDefineProperty(obj, key, {
        __proto__: null,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    } else if (ReflectHas(descriptor, "get")) {
      ObjectDefineProperty(obj, key, {
        __proto__: null,
        enumerable: true,
        configurable: true,
      });
    }
  }
}

declare const setlikeInnerSym: unique symbol;
const setlikeInner: typeof setlikeInnerSym = SymbolFor(
  "setlike_set",
) as typeof setlikeInnerSym;

// An object that wraps a Set (see setlikeObjectWrap).
interface SetlikeHost {
  [setlikeInner](): Set<unknown>;
}

// Ref: https://webidl.spec.whatwg.org/#es-setlike
function setlikeObjectWrap(objPrototype: object, readonly: boolean) {
  ObjectDefineProperties(objPrototype, {
    size: {
      __proto__: null,
      configurable: true,
      enumerable: true,
      get(this: SetlikeHost) {
        return SetPrototypeGetSize(this[setlikeInner]());
      },
    },
    [SymbolIterator]: {
      __proto__: null,
      configurable: true,
      enumerable: false,
      writable: true,
      value(this: SetlikeHost) {
        return (
          this[setlikeInner]() as unknown as { [key: symbol]: () => unknown }
        )[SymbolIterator]!();
      },
    },
    entries: {
      __proto__: null,
      configurable: true,
      enumerable: true,
      writable: true,
      value(this: SetlikeHost) {
        return SetPrototypeEntries(this[setlikeInner]());
      },
    },
    keys: {
      __proto__: null,
      configurable: true,
      enumerable: true,
      writable: true,
      value(this: SetlikeHost) {
        return SetPrototypeKeys(this[setlikeInner]());
      },
    },
    values: {
      __proto__: null,
      configurable: true,
      enumerable: true,
      writable: true,
      value(this: SetlikeHost) {
        return SetPrototypeValues(this[setlikeInner]());
      },
    },
    forEach: {
      __proto__: null,
      configurable: true,
      enumerable: true,
      writable: true,
      value(
        this: SetlikeHost,
        callbackfn: (value: unknown, key: unknown, set: Set<unknown>) => void,
        thisArg: unknown,
      ) {
        return SetPrototypeForEach(this[setlikeInner](), callbackfn, thisArg);
      },
    },
    has: {
      __proto__: null,
      configurable: true,
      enumerable: true,
      writable: true,
      value(this: SetlikeHost, value: unknown) {
        return SetPrototypeHas(this[setlikeInner](), value);
      },
    },
  });

  if (!readonly) {
    ObjectDefineProperties(objPrototype, {
      add: {
        __proto__: null,
        configurable: true,
        enumerable: true,
        writable: true,
        value(this: SetlikeHost, value: unknown) {
          return SetPrototypeAdd(this[setlikeInner](), value);
        },
      },
      delete: {
        __proto__: null,
        configurable: true,
        enumerable: true,
        writable: true,
        value(this: SetlikeHost, value: unknown) {
          return SetPrototypeDelete(this[setlikeInner](), value);
        },
      },
      clear: {
        __proto__: null,
        configurable: true,
        enumerable: true,
        writable: true,
        value(this: SetlikeHost) {
          return SetPrototypeClear(this[setlikeInner]());
        },
      },
    });
  }
}

internals.webidlBrand = brand;
// The subset of webidl needed by post-bootstrap classic scripts that can't
// `import` this module (e.g. the `deno desktop` init script, which defines
// web interfaces like `navigator.clipboard`).
//
// `converters` is deliberately NOT exposed. It is the live registry backing
// argument coercion for every web API in the process, and this object lands
// in every Deno runtime rather than just desktop, so handing it out would
// let anything with `internals` access rewrite how any API coerces its
// arguments. Only the individual converters a consumer needs belong here.
internals.webidl = ObjectFreeze({
  assertBranded,
  configureInterface,
  createBranded,
  illegalConstructor,
  requiredArguments,
  converters: ObjectFreeze({
    DOMString: converters["DOMString"],
  }),
});

export type { Converter, ConverterOptions, Converters };
export {
  assertBranded,
  AsyncSequence,
  brand,
  configureInterface,
  converters,
  createAsyncSequenceConverter,
  createBranded,
  createDictionaryConverter,
  createEnumConverter,
  createInterfaceConverter,
  createNullableConverter,
  createPromiseConverter,
  createRecordConverter,
  createSequenceConverter,
  illegalConstructor,
  invokeCallbackFunction,
  isAsyncSequence,
  makeException,
  mixinPairIterable,
  requiredArguments,
  setlikeInner,
  setlikeObjectWrap,
  type,
};
