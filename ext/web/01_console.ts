// Copyright 2018-2026 the Deno authors. MIT license.

// The console/inspect implementation lives in Rust (ext/web/console/); this
// file is a thin shim that wires the cppgc-wrapped `Console` class and the
// inspect ops into the historical JS export surface.

import { internals, primordials } from "ext:core/mod.js";
import {
  Console as ConsoleWrap,
  op_console_css_to_ansi,
  op_console_format_value,
  op_console_get_string_width,
  op_console_inspect,
  op_console_inspect_args,
  op_console_parse_css,
  op_console_parse_css_color,
  op_console_quote_string,
  op_console_strip_vt,
} from "ext:core/ops";
import { URLPrototype } from "ext:deno_web/00_url.js";
const {
  AggregateError,
  AggregateErrorPrototype,
  Array,
  ArrayBuffer,
  ArrayBufferPrototype,
  ArrayPrototype,
  BigIntPrototypeValueOf,
  Boolean,
  BooleanPrototype,
  BooleanPrototypeValueOf,
  DataView,
  DataViewPrototype,
  Date,
  DatePrototype,
  Error,
  ErrorCaptureStackTrace,
  ErrorPrototype,
  Function,
  FunctionPrototype,
  FunctionPrototypeToString,
  Map,
  MapPrototype,
  Number,
  NumberPrototype,
  NumberPrototypeValueOf,
  Object,
  ObjectAssign,
  ObjectCreate,
  ObjectDefineProperty,
  ObjectFreeze,
  ObjectIs,
  ObjectPrototype,
  ObjectPrototypeIsPrototypeOf,
  ObjectSetPrototypeOf,
  Promise,
  PromisePrototype,
  RangeError,
  RangeErrorPrototype,
  RegExp,
  RegExpPrototype,
  RegExpPrototypeToString,
  SafeArrayIterator,
  SafeRegExp,
  Set,
  SetPrototype,
  String,
  StringPrototype,
  StringPrototypeValueOf,
  Symbol,
  SymbolFor,
  SymbolHasInstance,
  SymbolPrototypeValueOf,
  SymbolToStringTag,
  TypedArray,
  TypedArrayPrototype,
  TypeError,
  TypeErrorPrototype,
  WeakMap,
  WeakMapPrototype,
  WeakSet,
  WeakSetPrototype,
} = primordials;

const EMPTY_OPTIONS = ObjectFreeze(ObjectSetPrototypeOf({}, null));

// ---------------------------------------------------------------------------
// no-color hooks (installed by the runtime bootstrap)

let noColorStdout: () => boolean = () => false;
let noColorStderr: () => boolean = () => false;

function setNoColorFns(stdoutFn: () => boolean, stderrFn: () => boolean) {
  noColorStdout = stdoutFn;
  noColorStderr = stderrFn;
}

function getStdoutNoColor() {
  return noColorStdout();
}

function getStderrNoColor() {
  return noColorStderr();
}

// ---------------------------------------------------------------------------
// styles / colors tables (exported; node's util.inspect builds on these)

const styles = {
  special: "cyan",
  number: "yellow",
  bigint: "yellow",
  boolean: "yellow",
  undefined: "grey",
  null: "bold",
  string: "green",
  symbol: "green",
  date: "magenta",
  // "name": intentionally not styling
  regexp: "red",
  module: "underline",
  internalError: "red",
  temporal: "cyan",
};

const defaultFG = 39;
const defaultBG = 49;

// Set Graphics Rendition https://en.wikipedia.org/wiki/ANSI_escape_code#graphics
// Each color consists of an array with the color code as first entry and the
// reset code as second entry.
const colors = {
  reset: [0, 0],
  bold: [1, 22],
  dim: [2, 22], // Alias: faint
  italic: [3, 23],
  underline: [4, 24],
  blink: [5, 25],
  // Swap foreground and background colors
  inverse: [7, 27], // Alias: swapcolors, swapColors
  hidden: [8, 28], // Alias: conceal
  strikethrough: [9, 29], // Alias: strikeThrough, crossedout, crossedOut
  doubleunderline: [21, 24], // Alias: doubleUnderline
  black: [30, defaultFG],
  red: [31, defaultFG],
  green: [32, defaultFG],
  yellow: [33, defaultFG],
  blue: [34, defaultFG],
  magenta: [35, defaultFG],
  cyan: [36, defaultFG],
  white: [37, defaultFG],
  bgBlack: [40, defaultBG],
  bgRed: [41, defaultBG],
  bgGreen: [42, defaultBG],
  bgYellow: [43, defaultBG],
  bgBlue: [44, defaultBG],
  bgMagenta: [45, defaultBG],
  bgCyan: [46, defaultBG],
  bgWhite: [47, defaultBG],
  framed: [51, 54],
  overlined: [53, 55],
  gray: [90, defaultFG], // Alias: grey, blackBright
  redBright: [91, defaultFG],
  greenBright: [92, defaultFG],
  yellowBright: [93, defaultFG],
  blueBright: [94, defaultFG],
  magentaBright: [95, defaultFG],
  cyanBright: [96, defaultFG],
  whiteBright: [97, defaultFG],
  bgGray: [100, defaultBG], // Alias: bgGrey, bgBlackBright
  bgRedBright: [101, defaultBG],
  bgGreenBright: [102, defaultBG],
  bgYellowBright: [103, defaultBG],
  bgBlueBright: [104, defaultBG],
  bgMagentaBright: [105, defaultBG],
  bgCyanBright: [106, defaultBG],
  bgWhiteBright: [107, defaultBG],
};

function defineColorAlias(target: string, alias: string) {
  ObjectDefineProperty(colors, alias, {
    __proto__: null,
    get() {
      return this[target];
    },
    set(value: unknown) {
      this[target] = value;
    },
    configurable: true,
    enumerable: false,
  });
}

defineColorAlias("gray", "grey");
defineColorAlias("gray", "blackBright");
defineColorAlias("bgGray", "bgGrey");
defineColorAlias("bgGray", "bgBlackBright");
defineColorAlias("dim", "faint");
defineColorAlias("strikethrough", "crossedout");
defineColorAlias("strikethrough", "strikeThrough");
defineColorAlias("strikethrough", "crossedOut");
defineColorAlias("hidden", "conceal");
defineColorAlias("inverse", "swapColors");
defineColorAlias("inverse", "swapcolors");
defineColorAlias("doubleunderline", "doubleUnderline");

// ---------------------------------------------------------------------------
// stylize helpers

// Marker recognized by the Rust engine so the table lookup runs natively.
const stylizeMarker = SymbolFor("Deno.privateConsoleStylize");

function stylizeNoColor(str: string) {
  return str;
}
ObjectDefineProperty(stylizeNoColor, stylizeMarker, {
  __proto__: null,
  value: "noColor",
  enumerable: false,
});

function createStylizeWithColor(
  styles: Record<string, string>,
  colors: Record<string, number[]>,
) {
  function stylizeWithColor(str: string, styleType: string) {
    const style = styles[styleType];
    if (style !== undefined) {
      const color = colors[style];
      if (color !== undefined) {
        return `\u001b[${color[0]}m${str}\u001b[${color[1]}m`;
      }
    }
    return str;
  }
  ObjectDefineProperty(stylizeWithColor, stylizeMarker, {
    __proto__: null,
    value: [styles, colors],
    enumerable: false,
  });
  return stylizeWithColor;
}

// ---------------------------------------------------------------------------
// intrinsics handed to the Rust engine on every call (captured here at
// module initialization so they are primordial-safe and snapshot-safe)

function getCwd() {
  try {
    return Deno.cwd();
  } catch {
    return undefined;
  }
}

function makeCrossContextStylize(
  stylize: (value: unknown, flavour: unknown) => unknown,
) {
  return ObjectSetPrototypeOf((value: unknown, flavour: unknown) => {
    let stylized;
    try {
      stylized = `${stylize(value, flavour)}`;
    } catch {
      // Continue regardless of error.
    }

    if (typeof stylized !== "string") return value;
    return stylized;
  }, null);
}

const intrinsics = {
  __proto__: null,
  functionToString: function functionToString() {
    return FunctionPrototypeToString(this);
  },
  regExpToString: function regExpToString() {
    // When the prototype was detached (e.g. `Object.setPrototypeOf(re, null)`),
    // `source`/`flags` are no longer reachable as properties and
    // RegExpPrototypeToString would yield "/undefined/undefined". Reconstruct a
    // real RegExp from the internal slots first (matches the old console).
    const re = ObjectPrototypeIsPrototypeOf(RegExpPrototype, this)
      ? this
      : new SafeRegExp(this as unknown as RegExp);
    return RegExpPrototypeToString(re);
  },
  numberValueOf: function numberValueOf() {
    return NumberPrototypeValueOf(this);
  },
  stringValueOf: function stringValueOf() {
    return StringPrototypeValueOf(this);
  },
  booleanValueOf: function booleanValueOf() {
    return BooleanPrototypeValueOf(this);
  },
  bigIntValueOf: function bigIntValueOf() {
    return BigIntPrototypeValueOf(this);
  },
  symbolValueOf: function symbolValueOf() {
    return SymbolPrototypeValueOf(this);
  },
  inspect,
  stylizeNoColor,
  createStylizeWithColor,
  styles,
  colors,
  objectPrototype: ObjectPrototype,
  errorPrototype: ErrorPrototype,
  // Special-cased builtin prototypes (`wellKnownPrototypes`), as flat
  // [prototype, name, constructor] triples.
  wellKnown: [
    ArrayPrototype,
    "Array",
    Array,
    ArrayBufferPrototype,
    "ArrayBuffer",
    ArrayBuffer,
    FunctionPrototype,
    "Function",
    Function,
    MapPrototype,
    "Map",
    Map,
    SetPrototype,
    "Set",
    Set,
    ObjectPrototype,
    "Object",
    Object,
    TypedArrayPrototype,
    "TypedArray",
    TypedArray,
    RegExpPrototype,
    "RegExp",
    RegExp,
    DatePrototype,
    "Date",
    Date,
    DataViewPrototype,
    "DataView",
    DataView,
    ErrorPrototype,
    "Error",
    Error,
    AggregateErrorPrototype,
    "AggregateError",
    AggregateError,
    RangeErrorPrototype,
    "RangeError",
    RangeError,
    TypeErrorPrototype,
    "TypeError",
    TypeError,
    BooleanPrototype,
    "Boolean",
    Boolean,
    NumberPrototype,
    "Number",
    Number,
    StringPrototype,
    "String",
    String,
    PromisePrototype,
    "Promise",
    Promise,
    WeakMapPrototype,
    "WeakMap",
    WeakMap,
    WeakSetPrototype,
    "WeakSet",
    WeakSet,
  ],
  getURLPrototype: () => URLPrototype,
  getCwd,
  makeCrossContextStylize,
};

// ---------------------------------------------------------------------------
// inspect entry points

const denoInspectDefaultOptions = {
  indentationLvl: 0,
  currentDepth: 0,
  stylize: stylizeNoColor,

  showHidden: false,
  depth: 4,
  colors: false,
  showProxy: false,
  breakLength: 80,
  escapeSequences: true,
  compact: 3,
  sorted: false,
  getters: false,

  // node only
  maxArrayLength: 100,
  maxStringLength: 10_000, // deno: strAbbreviateSize: 10_000
  customInspect: true,

  // deno only
  quotes: ['"', "'", "`"],
  iterableLimit: 100, // similar to node's maxArrayLength
  trailingComma: false,

  inspect,

  indentLevel: 0,
};

function getDefaultInspectOptions() {
  return {
    budget: {},
    seen: [],
    ...denoInspectDefaultOptions,
  };
}

class CSI {
  static kClear = "\x1b[1;1H";
  static kClearScreenDown = "\x1b[0J";
}

function quoteString(string: string, ctx: unknown) {
  return op_console_quote_string(string, ctx);
}

function getStringWidth(str: string, removeControlChars = true) {
  return op_console_get_string_width(str, removeControlChars);
}

function stripVTControlCharacters(str: string) {
  return op_console_strip_vt(str);
}

function formatNumber(
  fn: (str: string, type: string) => string,
  value: unknown,
) {
  // Format -0 as '-0'. Checking `value === -0` won't distinguish 0 from -0.
  return fn(ObjectIs(value, -0) ? "-0" : `${value}`, "number");
}

function formatBigInt(
  fn: (str: string, type: string) => string,
  value: unknown,
) {
  return fn(`${value}n`, "bigint");
}

function formatValue(ctx: unknown, value: unknown, recurseTimes?: number) {
  return op_console_format_value(intrinsics, ctx, value, recurseTimes ?? 0);
}

function inspectArgs(
  args: unknown[],
  inspectOptions: Record<string, unknown> = EMPTY_OPTIONS,
) {
  const colors = inspectOptions.colors ?? !noColorStdout();
  return op_console_inspect_args(intrinsics, args, {
    __proto__: null,
    ...inspectOptions,
    colors,
  });
}

function inspect(
  value: unknown,
  inspectOptions: Record<string, unknown> = EMPTY_OPTIONS,
) {
  return op_console_inspect(intrinsics, value, inspectOptions);
}

type CssRgb = [number, number, number];

interface Css {
  backgroundColor: CssRgb | string | null;
  color: CssRgb | string | null;
  fontWeight: string | null;
  fontStyle: string | null;
  textDecorationColor: CssRgb | null;
  textDecorationLine: string[];
}

function cssToAnsi(css: Css, prevCss: Css | null = null): string {
  return op_console_css_to_ansi(css, prevCss);
}

function parseCss(cssString: string): Css {
  return op_console_parse_css(cssString) as Css;
}

function parseCssColor(colorString: string): CssRgb | null {
  return op_console_parse_css_color(colorString) as CssRgb | null;
}

function getConsoleInspectOptions(noColor: boolean) {
  return {
    ...getDefaultInspectOptions(),
    colors: !noColor,
    stylize: noColor ? stylizeNoColor : createStylizeWithColor(styles, colors),
  };
}

// ---------------------------------------------------------------------------
// Console

const isConsoleInstance = Symbol("isConsoleInstance");

type PrintFunc = (message: string, level: number) => void;

// The cppgc-backed `Console` wrap from `ext:core/ops`.
interface ConsoleWrapInstance {
  indentLevel: number;
  log(...args: unknown[]): unknown;
  debug(...args: unknown[]): unknown;
  info(...args: unknown[]): unknown;
  dir(obj: unknown, options: unknown): unknown;
  warn(...args: unknown[]): unknown;
  error(...args: unknown[]): unknown;
  assert(condition: boolean, ...args: unknown[]): unknown;
  count(label: string): unknown;
  countReset(label: string): unknown;
  table(data: unknown, properties: unknown): unknown;
  time(label: string): unknown;
  timeLog(label: string, ...args: unknown[]): unknown;
  timeEnd(label: string): unknown;
  clear(): unknown;
}

/** Options for `console.dir()`, the same as `Deno.inspect()` takes. */
interface ConsoleDirOptions {
  /** Show non-enumerable properties. */
  showHidden?: boolean | undefined;
  /** How many levels to descend into nested objects (`Infinity` for all). */
  depth?: number | undefined;
  /** Color the output with ANSI escape codes. */
  colors?: boolean | undefined;
  /** Show the target and handler of proxies. */
  showProxy?: boolean | undefined;
  /** The line width at which the output is broken. */
  breakLength?: number | undefined;
  /** Escape control characters in strings. */
  escapeSequences?: boolean | undefined;
  /** How many inner levels are combined on one line, or `false` for none. */
  compact?: number | boolean | undefined;
  /** Sort the keys of objects, or give a comparison function. */
  sorted?: boolean | ((a: string, b: string) => number) | undefined;
  /** Call getters (`"get"` or `"set"` only those of that kind). */
  getters?: boolean | "get" | "set" | undefined;
  /** The most array elements to show. */
  maxArrayLength?: number | undefined;
  /** The longest string to show whole. */
  maxStringLength?: number | undefined;
  /** The most entries of a Set, Map or iterator to show. */
  iterableLimit?: number | undefined;
  /** Add a trailing comma to multi-line output. */
  trailingComma?: boolean | undefined;
  /** Call custom `Symbol.for("Deno.customInspect")` methods. */
  customInspect?: boolean | undefined;
}

class Console {
  #wrap: ConsoleWrapInstance | null = null;
  #printFunc: PrintFunc;
  // Reference to the namespace object returned from the constructor; `group`
  // routes its label through the namespace's (possibly inspector-wrapped)
  // `log` so DevTools renders the label inside the group container.
  #consoleRef: { log(...args: unknown[]): void };
  [isConsoleInstance] = false;

  #indentLevel = 0;

  // The cppgc-backed implementation can't be created while snapshotting
  // (no cppgc heap exists yet), so it is created lazily on first use.
  #getWrap() {
    if (this.#wrap === null) {
      const wrap: ConsoleWrapInstance = new ConsoleWrap(
        this.#printFunc,
        intrinsics,
        getStdoutNoColor,
        getStderrNoColor,
      );
      wrap.indentLevel = this.#indentLevel;
      this.#wrap = wrap;
    }
    return this.#wrap;
  }

  constructor(printFunc: PrintFunc) {
    this.#printFunc = printFunc;
    ObjectDefineProperty(this, "indentLevel", {
      __proto__: null,
      get: () => {
        return this.#wrap === null ? this.#indentLevel : this.#wrap.indentLevel;
      },
      set: (value: number) => {
        if (this.#wrap === null) {
          this.#indentLevel = value;
        } else {
          this.#wrap.indentLevel = value;
        }
      },
      enumerable: true,
      configurable: true,
    });
    this[isConsoleInstance] = true;

    // ref https://console.spec.whatwg.org/#console-namespace
    // For historical web-compatibility reasons, the namespace object for
    // console must have as its [[Prototype]] an empty object, created as if
    // by ObjectCreate(%ObjectPrototype%), instead of %ObjectPrototype%.
    const console = ObjectCreate(
      {},
      {
        [SymbolToStringTag]: {
          __proto__: null,
          enumerable: false,
          writable: false,
          configurable: true,
          value: "console",
        },
      },
    );
    ObjectAssign(console, this);
    this.#consoleRef = console;
    return console;
  }

  // The cppgc-backed wrap methods are exposed as ops, whose `()` Rust return
  // maps to JS `null`. Console methods must return `undefined` per the spec
  // (e.g. the REPL prints the eval result of `console.log(1)` as `undefined`),
  // so these wrappers discard the wrap's return value.
  log = (...args: unknown[]) => {
    this.#getWrap().log(...new SafeArrayIterator(args));
  };

  debug = (...args: unknown[]) => {
    this.#getWrap().debug(...new SafeArrayIterator(args));
  };

  info = (...args: unknown[]) => {
    this.#getWrap().info(...new SafeArrayIterator(args));
  };

  dir = (
    obj: unknown = undefined,
    options: ConsoleDirOptions = EMPTY_OPTIONS,
  ) => {
    this.#getWrap().dir(obj, options);
  };

  // Per https://console.spec.whatwg.org/#dirxml, dirxml uses the log
  // printer (not dir). Use a fresh arrow so the method's .name is "dirxml".
  dirxml = (...args: unknown[]) => {
    this.log(...new SafeArrayIterator(args));
  };

  warn = (...args: unknown[]) => {
    this.#getWrap().warn(...new SafeArrayIterator(args));
  };

  error = (...args: unknown[]) => {
    this.#getWrap().error(...new SafeArrayIterator(args));
  };

  assert = (condition: unknown = false, ...args: unknown[]) => {
    // `#[op2]` converts the `bool` arg with strict identity (=== true), not
    // ToBoolean, so coerce here to match the WHATWG console spec (truthy
    // condition passes).
    this.#getWrap().assert(!!condition, ...new SafeArrayIterator(args));
  };

  count = (label: unknown = "default") => {
    this.#getWrap().count(String(label));
  };

  countReset = (label: unknown = "default") => {
    this.#getWrap().countReset(String(label));
  };

  table = (
    data: unknown = undefined,
    properties: string[] | undefined = undefined,
  ) => {
    this.#getWrap().table(data, properties);
  };

  time = (label: unknown = "default") => {
    this.#getWrap().time(String(label));
  };

  timeLog = (label: unknown = "default", ...args: unknown[]) => {
    this.#getWrap().timeLog(String(label), ...new SafeArrayIterator(args));
  };

  timeEnd = (label: unknown = "default") => {
    this.#getWrap().timeEnd(String(label));
  };

  group = (...label: unknown[]) => {
    if (label.length > 0) {
      // Route through the namespace object's `log` so that, when the
      // inspector wraps console methods, both the V8 console binding (for
      // DevTools) and the internal `log` (for the terminal) are invoked.
      this.#consoleRef.log(...new SafeArrayIterator(label));
    }
    this.#getWrap().indentLevel++;
  };

  groupCollapsed = this.group;

  groupEnd = () => {
    const wrap = this.#getWrap();
    if (wrap.indentLevel > 0) {
      wrap.indentLevel--;
    }
  };

  clear = () => {
    this.#getWrap().clear();
  };

  trace = (...args: unknown[]) => {
    const message = inspectArgs(args, {
      ...getConsoleInspectOptions(noColorStderr()),
      indentLevel: 0,
    });
    const err: { name: string; message: unknown; stack?: string } = {
      name: "Trace",
      message,
    };
    ErrorCaptureStackTrace(err, this.trace);
    this.#printFunc(err.stack!, 4);
    this.#printFunc("\n", 4);
  };

  // These methods are noops, but when the inspector is connected, they
  // call into V8.
  profile = (_label?: unknown) => {};
  profileEnd = (_label?: unknown) => {};
  timeStamp = (_label?: unknown) => {};

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Symbol.hasInstance receives an arbitrary value
  static [SymbolHasInstance](instance: any) {
    return instance[isConsoleInstance];
  }
}

const customInspect = SymbolFor("Deno.customInspect");

// Expose these fields to internalObject for tests.
internals.Console = Console;
internals.cssToAnsi = cssToAnsi;
internals.inspectArgs = inspectArgs;
internals.parseCss = parseCss;
internals.parseCssColor = parseCssColor;

export {
  colors,
  Console,
  createStylizeWithColor,
  CSI,
  customInspect,
  formatBigInt,
  formatNumber,
  formatValue,
  getConsoleInspectOptions,
  getDefaultInspectOptions,
  getStderrNoColor,
  getStdoutNoColor,
  getStringWidth,
  inspect,
  inspectArgs,
  quoteString,
  setNoColorFns,
  stripVTControlCharacters,
  styles,
};
