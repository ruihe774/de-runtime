// Copyright 2018-2026 the Deno authors. MIT license.

// @ts-check

import { core, primordials } from "ext:core/mod.js";
import { op_decode_binary_string } from "ext:core/ops";
const {
  ObjectPrototypeIsPrototypeOf,
  TypedArrayPrototypeSubarray,
  TypeErrorPrototype,
  Uint8Array,
  Uint8ArrayFromBase64,
  Uint8ArrayPrototypeSetFromBase64,
  Uint8ArrayPrototypeToBase64,
} = primordials;

import * as webidl from "ext:deno_webidl/00_webidl.js";
import { DOMException } from "ext:deno_web/01_dom_exception.js";

// Forgiving-base64 decode: ASCII whitespace is skipped and the padding is
// optional, which is what the `loose` last-chunk handling accepts. Any other
// invalid input is a SyntaxError.
const DECODE_OPTIONS = {
  __proto__: null,
  lastChunkHandling: "loose",
} as const;

// Allocating a typed array costs about 1 us (its backing store), far more than
// the conversion of a short string, so the calls share one buffer. Only
// the input that does not fit allocates its own.
const SCRATCH_SIZE = 8192;
let scratch: Uint8Array | undefined;

/**
 * @param {string} data
 * @returns {string}
 */
function atob(data: string) {
  const prefix = "Failed to execute 'atob'";
  webidl.requiredArguments(arguments.length, 1, prefix);
  data = webidl.converters.DOMString(data, prefix, "Argument 1");
  scratch ??= new Uint8Array(SCRATCH_SIZE);
  let bytes;
  try {
    const { read, written } = Uint8ArrayPrototypeSetFromBase64(
      scratch,
      data,
      DECODE_OPTIONS,
    );
    bytes =
      read === data.length
        ? TypedArrayPrototypeSubarray(scratch, 0, written)
        : Uint8ArrayFromBase64(data, DECODE_OPTIONS); // too long for the scratch buffer
  } catch {
    throw new DOMException("Failed to decode base64", "InvalidCharacterError");
  }
  return core.encodeBinaryString(bytes);
}

/**
 * @param {string} data
 * @returns {string}
 */
function btoa(data: string) {
  const prefix = "Failed to execute 'btoa'";
  webidl.requiredArguments(arguments.length, 1, prefix);
  data = webidl.converters.DOMString(data, prefix, "Argument 1");
  const length = data.length;
  let out;
  if (length <= SCRATCH_SIZE) {
    scratch ??= new Uint8Array(SCRATCH_SIZE);
    out = scratch;
  } else {
    out = new Uint8Array(length);
  }
  try {
    op_decode_binary_string(data, out);
    return Uint8ArrayPrototypeToBase64(
      TypedArrayPrototypeSubarray(out, 0, length),
    );
  } catch (e) {
    if (ObjectPrototypeIsPrototypeOf(TypeErrorPrototype, e as object)) {
      throw new DOMException(
        "Cannot encode string: string contains characters outside of the Latin1 range",
        "InvalidCharacterError",
      );
    }
    throw e;
  }
}

export { atob, btoa };
