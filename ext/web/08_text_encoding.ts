// Copyright 2018-2026 the Deno authors. MIT license.

// @ts-check

import { core, primordials } from "ext:core/mod.js";
import {
  op_encoding_decode,
  op_encoding_decode_single,
  op_encoding_decode_utf8,
  op_encoding_decode_utf8_ascii_only,
  op_encoding_encode_into,
  op_encoding_encode_into_fallback,
  op_encoding_new_decoder,
  op_encoding_normalize_label,
} from "ext:core/ops";
const { isDataView, isSharedArrayBuffer, isTypedArray } = core;
const {
  DataViewPrototypeGetBuffer,
  DataViewPrototypeGetByteLength,
  DataViewPrototypeGetByteOffset,
  MathTrunc,
  ObjectPrototypeIsPrototypeOf,
  ObjectSetPrototypeOf,
  PromiseReject,
  PromiseResolve,
  StringPrototypeCharCodeAt,
  StringPrototypeSlice,
  SymbolFor,
  TypedArrayPrototypeGetBuffer,
  TypedArrayPrototypeGetByteLength,
  TypedArrayPrototypeGetByteOffset,
  TypedArrayPrototypeGetSymbolToStringTag,
  TypedArrayPrototypeSubarray,
  Uint32Array,
  Uint8Array,
} = primordials;

import { markNotSerializable } from "ext:deno_web/00_not_serializable.js";
import * as webidl from "ext:deno_webidl/00_webidl.js";
import { createFilteredInspectProxy } from "ext:deno_web/00_inspect_proxy.js";
import { bufferSourceByteLength } from "ext:deno_web/00_infra.js";

interface TextDecoderOptions {
  fatal?: boolean;
  ignoreBOM?: boolean;
}

interface TextDecodeOptions {
  stream?: boolean;
}

interface StreamController<T> {
  enqueue(chunk: T): void;
}

type CustomInspect = (value: unknown, options: unknown) => string;

class TextDecoder {
  declare [webidl.brand]: typeof webidl.brand;
  /** @type {string} */
  #encoding;
  /** @type {boolean} */
  #fatal;
  /** @type {boolean} */
  #ignoreBOM;
  /** @type {boolean} */
  #utf8SinglePass;

  /** @type {object | null} */
  #handle = null;
  // ASCII chunks bypass the streaming decoder, but still consume the BOM position.
  #hasDecodedAscii = false;

  /**
   * @param {string} label
   * @param {TextDecoderOptions} options
   */
  constructor(
    label = "utf-8",
    options: TextDecoderOptions | undefined = undefined,
  ) {
    const prefix = "Failed to construct 'TextDecoder'";
    label = webidl.converters.DOMString(label, prefix, "Argument 1");
    const converted = webidl.converters.TextDecoderOptions(
      options,
      prefix,
      "Argument 2",
    );
    // Fast path for common UTF-8 labels - avoid Rust op call
    let encoding;
    if (
      label === "utf-8" ||
      label === "utf8" ||
      label === "unicode-1-1-utf-8"
    ) {
      encoding = "utf-8";
    } else {
      try {
        encoding = op_encoding_normalize_label(label);
      } catch (err) {
        // The op only rejects unknown encoding labels; Node attaches
        // ERR_ENCODING_NOT_SUPPORTED to that error.
        if (
          err !== null &&
          typeof err === "object" &&
          (err as { code?: string }).code === undefined
        ) {
          (err as { code?: string }).code = "ERR_ENCODING_NOT_SUPPORTED";
        }
        throw err;
      }
    }
    this.#encoding = encoding;
    this.#fatal = converted.fatal;
    this.#ignoreBOM = converted.ignoreBOM;
    this.#utf8SinglePass = encoding === "utf-8" && !converted.fatal;
    this[webidl.brand] = webidl.brand;
  }

  /** @returns {string} */
  get encoding() {
    webidl.assertBranded(this, TextDecoderPrototype);
    return this.#encoding;
  }

  /** @returns {boolean} */
  get fatal() {
    webidl.assertBranded(this, TextDecoderPrototype);
    return this.#fatal;
  }

  /** @returns {boolean} */
  get ignoreBOM() {
    webidl.assertBranded(this, TextDecoderPrototype);
    return this.#ignoreBOM;
  }

  /**
   * @param {BufferSource} [input]
   * @param {TextDecodeOptions} options
   */
  decode(
    input: Uint8Array = new Uint8Array(),
    options: TextDecodeOptions | undefined = undefined,
  ) {
    webidl.assertBranded(this, TextDecoderPrototype);
    // Hyper-fast path: handles the dominant case of
    // `new TextDecoder().decode(bytes)` on a regular (non-SAB) Uint8Array.
    // Skips the second buffer/SAB lookup, the options/stream branches and the
    // try/finally that the slow path needs.
    if (
      options === undefined &&
      this.#utf8SinglePass &&
      this.#handle === null &&
      !this.#hasDecodedAscii &&
      TypedArrayPrototypeGetSymbolToStringTag(input) === "Uint8Array" &&
      !isSharedArrayBuffer(TypedArrayPrototypeGetBuffer(input))
    ) {
      return op_encoding_decode_utf8(input, this.#ignoreBOM);
    }
    if (input !== undefined) {
      // Fast path: skip full BufferSource validation for Uint8Array
      if (
        !(TypedArrayPrototypeGetSymbolToStringTag(input) === "Uint8Array") ||
        isSharedArrayBuffer(TypedArrayPrototypeGetBuffer(input))
      ) {
        const prefix = "Failed to execute 'decode' on 'TextDecoder'";
        input = webidl.converters.BufferSource(input, prefix, "Argument 1", {
          allowShared: true,
        }) as Uint8Array;
      }
    }
    let stream = false;
    if (options !== undefined) {
      const prefix = "Failed to execute 'decode' on 'TextDecoder'";
      const converted = webidl.converters.TextDecodeOptions(
        options,
        prefix,
        "Argument 2",
      );
      stream = converted.stream;
    }

    if (stream && bufferSourceByteLength(input) === 0) {
      return "";
    }

    try {
      /** @type {ArrayBufferLike} */
      let buffer: ArrayBufferLike = input as unknown as ArrayBufferLike;
      if (isTypedArray(input)) {
        buffer = TypedArrayPrototypeGetBuffer(/** @type {Uint8Array} */ input);
      } else if (isDataView(input)) {
        buffer = DataViewPrototypeGetBuffer(/** @type {DataView} */ input);
      }

      // Note from spec: implementations are strongly encouraged to use an implementation strategy that avoids this copy.
      // When doing so they will have to make sure that changes to input do not affect future calls to decode().
      if (isSharedArrayBuffer(buffer)) {
        // We clone the data into a private, non-shared ArrayBuffer so we can
        // pass it to Rust. This copy is mandatory: another thread can mutate a
        // SharedArrayBuffer while V8 performs its two-pass UTF-8 decode (first
        // sizing the output, then writing it), and a mutation in between can
        // make the write pass emit more code units than were allocated,
        // corrupting native memory.
        //
        // We first build a `Uint8Array` view over the selected range of the
        // shared buffer (the raw bytes, regardless of `input`'s element type),
        // then pass that view to the `Uint8Array` constructor. Constructing a
        // TypedArray from a TypedArray argument (as opposed to a
        // `buffer, byteOffset, byteLength` triple, which only creates another
        // view) copies the data into a fresh, non-shared ArrayBuffer.
        if (isTypedArray(input)) {
          input = new Uint8Array(
            new Uint8Array(
              buffer,
              TypedArrayPrototypeGetByteOffset(/** @type {Uint8Array} */ input),
              TypedArrayPrototypeGetByteLength(/** @type {Uint8Array} */ input),
            ),
          );
        } else if (isDataView(input)) {
          input = new Uint8Array(
            new Uint8Array(
              buffer,
              DataViewPrototypeGetByteOffset(/** @type {DataView} */ input),
              DataViewPrototypeGetByteLength(/** @type {DataView} */ input),
            ),
          );
        } else {
          input = new Uint8Array(new Uint8Array(buffer));
        }
      }

      // Fast path for single pass encoding.
      if (!stream && this.#handle === null) {
        // Fast path for utf8 single pass encoding.
        if (this.#utf8SinglePass) {
          return op_encoding_decode_utf8(
            input,
            this.#ignoreBOM || this.#hasDecodedAscii,
          );
        }

        return op_encoding_decode_single(
          input,
          this.#encoding,
          this.#fatal,
          this.#ignoreBOM,
        );
      }

      // Streaming UTF-8 fast path. While the decoder has no pending state
      // (`#handle === null`), an ASCII-only chunk decodes the same way
      // single-pass would: there are no partial codepoints to carry over,
      // so we can hand V8 the bytes directly as a one-byte string and skip
      // both the `Vec<u16>` allocation and the UTF-8 -> UTF-16 conversion
      // in `op_encoding_decode`. `op_encoding_decode_utf8_ascii_only`
      // returns `null` for any non-ASCII byte, in which case we fall
      // through to the general streaming op (which will create the handle).
      if (stream && this.#utf8SinglePass && this.#handle === null) {
        const ascii = op_encoding_decode_utf8_ascii_only(input);
        if (ascii !== null) {
          if (ascii.length > 0) this.#hasDecodedAscii = true;
          return ascii;
        }
      }

      if (this.#handle === null) {
        this.#handle = op_encoding_new_decoder(
          this.#encoding,
          this.#fatal,
          this.#ignoreBOM || this.#hasDecodedAscii,
        );
      }
      return op_encoding_decode(input, this.#handle, stream);
    } finally {
      if (!stream) {
        this.#handle = null;
        this.#hasDecodedAscii = false;
      }
    }
  }

  [SymbolFor("Deno.privateCustomInspect")](
    inspect: CustomInspect,
    inspectOptions: unknown,
  ) {
    return inspect(
      createFilteredInspectProxy({
        object: this,
        evaluate: ObjectPrototypeIsPrototypeOf(TextDecoderPrototype, this),
        keys: ["encoding", "fatal", "ignoreBOM"],
      }),
      inspectOptions,
    );
  }
}

webidl.configureInterface(TextDecoder);
const TextDecoderPrototype = TextDecoder.prototype;

class TextEncoder {
  declare [webidl.brand]: typeof webidl.brand;
  constructor() {
    this[webidl.brand] = webidl.brand;
  }

  /** @returns {string} */
  get encoding() {
    webidl.assertBranded(this, TextEncoderPrototype);
    return "utf-8";
  }

  /**
   * @param {string} input
   * @returns {Uint8Array}
   */
  encode(input = "") {
    webidl.assertBranded(this, TextEncoderPrototype);
    // Fast path: if input is already a string, skip DOMString converter
    if (typeof input !== "string") {
      input = webidl.converters.DOMString(
        input,
        "Failed to execute 'encode' on 'TextEncoder'",
        "Argument 1",
      );
    }
    return core.encode(input);
  }

  /**
   * @param {string} source
   * @param {Uint8Array} destination
   * @returns {TextEncoderEncodeIntoResult}
   */
  encodeInto(source: string, destination: Uint8Array) {
    webidl.assertBranded(this, TextEncoderPrototype);
    // Fast path: source is already a string and destination is already a
    // regular Uint8Array. Skips the DOMString and Uint8Array WebIDL converters
    // (and the per-call `{ allowShared: true }` opts allocation that the
    // Uint8Array converter takes). The op already replaces lone surrogates
    // with the U+FFFD replacement character (matching USVString semantics).
    if (
      typeof source !== "string" ||
      TypedArrayPrototypeGetSymbolToStringTag(destination) !== "Uint8Array"
    ) {
      const prefix = "Failed to execute 'encodeInto' on 'TextEncoder'";
      // The WebIDL type of `source` is `USVString`, but the ops bindings
      // already convert lone surrogates to the replacement character.
      source = webidl.converters.DOMString(source, prefix, "Argument 1");
      destination = webidl.converters.Uint8Array(
        destination,
        prefix,
        "Argument 2",
        encodeIntoOpts,
      );
    }
    const packed = op_encoding_encode_into(source, destination);
    if (packed === ENCODE_INTO_PACKED_SENTINEL) {
      op_encoding_encode_into_fallback(source, destination, encodeIntoBuf);
      return {
        read: encodeIntoBuf[0],
        written: encodeIntoBuf[1],
      };
    }
    const read = MathTrunc(packed / ENCODE_INTO_PACKED_MULTIPLIER);
    return {
      read,
      written: packed - read * ENCODE_INTO_PACKED_MULTIPLIER,
    };
  }

  [SymbolFor("Deno.privateCustomInspect")](
    inspect: CustomInspect,
    inspectOptions: unknown,
  ) {
    return inspect(
      createFilteredInspectProxy({
        object: this,
        evaluate: ObjectPrototypeIsPrototypeOf(TextEncoderPrototype, this),
        keys: ["encoding"],
      }),
      inspectOptions,
    );
  }
}

const encodeIntoBuf = new Uint32Array(2);
const encodeIntoOpts = ObjectSetPrototypeOf({ allowShared: true }, null);

const ENCODE_INTO_PACKED_SENTINEL = -1;
const ENCODE_INTO_PACKED_MULTIPLIER = 0x100000000;

webidl.configureInterface(TextEncoder);
const TextEncoderPrototype = TextEncoder.prototype;

class TextDecoderStream {
  declare [webidl.brand]: typeof webidl.brand;
  /** @type {TextDecoder} */
  #decoder;
  /** @type {TransformStream<BufferSource, string>} */
  #transform;

  /**
   * @param {string} label
   * @param {TextDecoderOptions} options
   */
  constructor(
    label = "utf-8",
    options: TextDecoderOptions | undefined = undefined,
  ) {
    const prefix = "Failed to construct 'TextDecoderStream'";
    label = webidl.converters.DOMString(label, prefix, "Argument 1");
    const converted = webidl.converters.TextDecoderOptions(
      options,
      prefix,
      "Argument 2",
    );
    this.#decoder = new TextDecoder(label, converted);
    this.#transform = new TransformStream({
      // The transform and flush functions need access to TextDecoderStream's
      // `this`, so they are defined as functions rather than methods.
      // Synchronous transform: the TransformStream fast path resolves the write
      // without a per-chunk promise or microtask hop when transform() returns
      // undefined. Throws propagate to the stream via transformAlgorithm.
      transform: (chunk: unknown, controller: StreamController<string>) => {
        const buffer = webidl.converters.BufferSource(chunk, prefix, "chunk", {
          allowShared: true,
        }) as Uint8Array;
        const decoded = this.#decoder.decode(buffer, { stream: true });
        if (decoded) {
          controller.enqueue(decoded);
        }
      },
      flush: (controller: StreamController<string>) => {
        try {
          const final = this.#decoder.decode();
          if (final) {
            controller.enqueue(final);
          }
          return PromiseResolve();
        } catch (err) {
          return PromiseReject(err);
        }
      },
      cancel: (_reason: unknown) => {
        try {
          this.#decoder.decode();
          return PromiseResolve();
        } catch (err) {
          return PromiseReject(err);
        }
      },
    });
    this[webidl.brand] = webidl.brand;
  }

  /** @returns {string} */
  get encoding() {
    webidl.assertBranded(this, TextDecoderStreamPrototype);
    return this.#decoder.encoding;
  }

  /** @returns {boolean} */
  get fatal() {
    webidl.assertBranded(this, TextDecoderStreamPrototype);
    return this.#decoder.fatal;
  }

  /** @returns {boolean} */
  get ignoreBOM() {
    webidl.assertBranded(this, TextDecoderStreamPrototype);
    return this.#decoder.ignoreBOM;
  }

  /** @returns {ReadableStream<string>} */
  get readable() {
    webidl.assertBranded(this, TextDecoderStreamPrototype);
    return this.#transform.readable;
  }

  /** @returns {WritableStream<BufferSource>} */
  get writable() {
    webidl.assertBranded(this, TextDecoderStreamPrototype);
    return this.#transform.writable;
  }

  [SymbolFor("Deno.privateCustomInspect")](
    inspect: CustomInspect,
    inspectOptions: unknown,
  ) {
    return inspect(
      createFilteredInspectProxy({
        object: this,
        evaluate: ObjectPrototypeIsPrototypeOf(
          TextDecoderStreamPrototype,
          this,
        ),
        keys: ["encoding", "fatal", "ignoreBOM", "readable", "writable"],
      }),
      inspectOptions,
    );
  }
}

webidl.configureInterface(TextDecoderStream);
const TextDecoderStreamPrototype = TextDecoderStream.prototype;

class TextEncoderStream {
  declare [webidl.brand]: typeof webidl.brand;
  /** @type {string | null} */
  #pendingHighSurrogate: string | null = null;
  /** @type {TransformStream<string, Uint8Array>} */
  #transform;

  constructor() {
    this.#transform = new TransformStream({
      // The transform and flush functions need access to TextEncoderStream's
      // `this`, so they are defined as functions rather than methods.
      // Synchronous transform: the TransformStream fast path resolves the write
      // without a per-chunk promise or microtask hop when transform() returns
      // undefined. Throws propagate to the stream via transformAlgorithm.
      transform: (chunk: string, controller: StreamController<Uint8Array>) => {
        chunk = webidl.converters.DOMString(chunk);
        if (chunk === "") {
          return;
        }
        if (this.#pendingHighSurrogate !== null) {
          chunk = this.#pendingHighSurrogate + chunk;
        }
        const lastCodeUnit = StringPrototypeCharCodeAt(chunk, chunk.length - 1);
        if (0xd800 <= lastCodeUnit && lastCodeUnit <= 0xdbff) {
          this.#pendingHighSurrogate = StringPrototypeSlice(chunk, -1);
          chunk = StringPrototypeSlice(chunk, 0, -1);
        } else {
          this.#pendingHighSurrogate = null;
        }
        if (chunk) {
          controller.enqueue(core.encode(chunk));
        }
      },
      flush: (controller: StreamController<Uint8Array>) => {
        try {
          if (this.#pendingHighSurrogate !== null) {
            controller.enqueue(new Uint8Array([0xef, 0xbf, 0xbd]));
          }
          return PromiseResolve();
        } catch (err) {
          return PromiseReject(err);
        }
      },
    });
    this[webidl.brand] = webidl.brand;
  }

  /** @returns {string} */
  get encoding() {
    webidl.assertBranded(this, TextEncoderStreamPrototype);
    return "utf-8";
  }

  /** @returns {ReadableStream<Uint8Array>} */
  get readable() {
    webidl.assertBranded(this, TextEncoderStreamPrototype);
    return this.#transform.readable;
  }

  /** @returns {WritableStream<string>} */
  get writable() {
    webidl.assertBranded(this, TextEncoderStreamPrototype);
    return this.#transform.writable;
  }

  [SymbolFor("Deno.privateCustomInspect")](
    inspect: CustomInspect,
    inspectOptions: unknown,
  ) {
    return inspect(
      createFilteredInspectProxy({
        object: this,
        evaluate: ObjectPrototypeIsPrototypeOf(
          TextEncoderStreamPrototype,
          this,
        ),
        keys: ["encoding", "readable", "writable"],
      }),
      inspectOptions,
    );
  }
}

webidl.configureInterface(TextEncoderStream);
const TextEncoderStreamPrototype = TextEncoderStream.prototype;

webidl.converters.TextDecoderOptions = webidl.createDictionaryConverter(
  "TextDecoderOptions",
  [
    {
      key: "fatal",
      converter: webidl.converters.boolean,
      defaultValue: false,
    },
    {
      key: "ignoreBOM",
      converter: webidl.converters.boolean,
      defaultValue: false,
    },
  ],
);
webidl.converters.TextDecodeOptions = webidl.createDictionaryConverter(
  "TextDecodeOptions",
  [
    {
      key: "stream",
      converter: webidl.converters.boolean,
      defaultValue: false,
    },
  ],
);

/**
 * @param {Uint8Array} bytes
 */
function decode(bytes: Uint8Array, encoding: string) {
  const BOMEncoding = BOMSniff(bytes);
  if (BOMEncoding !== null) {
    encoding = BOMEncoding;
    const start = BOMEncoding === "UTF-8" ? 3 : 2;
    bytes = TypedArrayPrototypeSubarray(bytes, start);
  }
  return new TextDecoder(encoding).decode(bytes);
}

/**
 * @param {Uint8Array} bytes
 */
function BOMSniff(bytes: Uint8Array) {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return "UTF-8";
  }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return "UTF-16BE";
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return "UTF-16LE";
  return null;
}

markNotSerializable(TextEncoderPrototype);
markNotSerializable(TextDecoderPrototype);
markNotSerializable(TextEncoderStreamPrototype);
markNotSerializable(TextDecoderStreamPrototype);

export {
  decode,
  TextDecoder,
  TextDecoderStream,
  TextEncoder,
  TextEncoderStream,
};
