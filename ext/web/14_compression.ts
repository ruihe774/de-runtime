// Copyright 2018-2026 the Deno authors. MIT license.

// @ts-check

import { primordials } from "ext:core/mod.js";
import {
  op_compression_finish,
  op_compression_new,
  op_compression_write,
} from "ext:core/ops";
const {
  SymbolFor,
  ObjectPrototypeIsPrototypeOf,
  TypeError,
  TypeErrorPrototype,
  TypedArrayPrototypeGetByteLength,
} = primordials;

import * as webidl from "ext:deno_webidl/00_webidl.js";
import { createFilteredInspectProxy } from "ext:deno_web/00_inspect_proxy.js";
import type { BufferSource } from "ext:deno_web/00_infra.js";
import {
  type ReadableStream,
  TransformStream,
  type TransformStreamDefaultController,
  type WritableStream,
} from "ext:deno_web/06_streams.js";

type CompressionFormat = "deflate" | "deflate-raw" | "gzip" | "brotli";

webidl.converters.CompressionFormat = webidl.createEnumConverter(
  "CompressionFormat",
  ["deflate", "deflate-raw", "gzip", "brotli"],
);

// Convert a chunk to a BufferSource, attaching the Node.js-style error `code`
// that `node:stream/web` consumers rely on. `null` is reported specifically as
// `ERR_STREAM_NULL_VALUES`; any other non-BufferSource value fails the WebIDL
// conversion and is tagged `ERR_INVALID_ARG_TYPE`.
function convertChunk(chunk: unknown, prefix: string) {
  if (chunk === null) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- attaches a Node-style `code` or catches an arbitrary error
    const err: any = new TypeError("May not write null values to stream");
    err.code = "ERR_STREAM_NULL_VALUES";
    throw err;
  }
  try {
    return webidl.converters.BufferSource(chunk, prefix, "chunk") as
      ArrayBuffer | ArrayBufferView;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- attaches a Node-style `code` or catches an arbitrary error
  } catch (err: any) {
    if (ObjectPrototypeIsPrototypeOf(TypeErrorPrototype, err)) {
      err.code = "ERR_INVALID_ARG_TYPE";
    }
    throw err;
  }
}

class CompressionStream {
  #transform: TransformStream<BufferSource, Uint8Array>;

  constructor(format: CompressionFormat) {
    const prefix = "Failed to construct 'CompressionStream'";
    webidl.requiredArguments(arguments.length, 1, prefix);
    const formatName = webidl.converters.CompressionFormat(
      format,
      prefix,
      "Argument 1",
    ) as string;

    const rid = op_compression_new(formatName, false);

    this.#transform = new TransformStream<BufferSource, Uint8Array>({
      transform(
        chunk: BufferSource,
        controller: TransformStreamDefaultController,
      ) {
        const output = op_compression_write(rid, convertChunk(chunk, prefix));
        maybeEnqueue(controller, output);
      },
      flush(controller: TransformStreamDefaultController) {
        const output = op_compression_finish(rid, true);
        maybeEnqueue(controller, output);
      },
      cancel: (_reason: unknown) => {
        op_compression_finish(rid, false);
      },
    });

    (this as Record<symbol, unknown>)[webidl.brand] = webidl.brand;
  }

  get readable(): ReadableStream<Uint8Array> {
    webidl.assertBranded(this, CompressionStreamPrototype);
    return this.#transform.readable;
  }

  get writable(): WritableStream<BufferSource> {
    webidl.assertBranded(this, CompressionStreamPrototype);
    return this.#transform.writable;
  }

  [SymbolFor("Deno.privateCustomInspect")](
    inspect: (v: unknown, o: unknown) => string,
    inspectOptions: unknown,
  ) {
    return inspect(
      createFilteredInspectProxy({
        object: this,
        evaluate: ObjectPrototypeIsPrototypeOf(
          CompressionStreamPrototype,
          this,
        ),
        keys: ["readable", "writable"],
      }),
      inspectOptions,
    );
  }
}

webidl.configureInterface(CompressionStream);
const CompressionStreamPrototype = CompressionStream.prototype;

class DecompressionStream {
  #transform: TransformStream<BufferSource, Uint8Array>;

  constructor(format: CompressionFormat) {
    const prefix = "Failed to construct 'DecompressionStream'";
    webidl.requiredArguments(arguments.length, 1, prefix);
    const formatName = webidl.converters.CompressionFormat(
      format,
      prefix,
      "Argument 1",
    ) as string;

    const rid = op_compression_new(formatName, true);

    this.#transform = new TransformStream<BufferSource, Uint8Array>({
      transform(
        chunk: BufferSource,
        controller: TransformStreamDefaultController,
      ) {
        const output = op_compression_write(rid, convertChunk(chunk, prefix));
        maybeEnqueue(controller, output);
      },
      flush(controller: TransformStreamDefaultController) {
        const output = op_compression_finish(rid, true);
        maybeEnqueue(controller, output);
      },
      cancel: (_reason: unknown) => {
        op_compression_finish(rid, false);
      },
    });

    (this as Record<symbol, unknown>)[webidl.brand] = webidl.brand;
  }

  get readable(): ReadableStream<Uint8Array> {
    webidl.assertBranded(this, DecompressionStreamPrototype);
    return this.#transform.readable;
  }

  get writable(): WritableStream<BufferSource> {
    webidl.assertBranded(this, DecompressionStreamPrototype);
    return this.#transform.writable;
  }

  [SymbolFor("Deno.privateCustomInspect")](
    inspect: (v: unknown, o: unknown) => string,
    inspectOptions: unknown,
  ) {
    return inspect(
      createFilteredInspectProxy({
        object: this,
        evaluate: ObjectPrototypeIsPrototypeOf(
          DecompressionStreamPrototype,
          this,
        ),
        keys: ["readable", "writable"],
      }),
      inspectOptions,
    );
  }
}

function maybeEnqueue(
  controller: TransformStreamDefaultController,
  output: Uint8Array | null | undefined,
) {
  if (output && TypedArrayPrototypeGetByteLength(output) > 0) {
    controller.enqueue(output);
  }
}

webidl.configureInterface(DecompressionStream);
const DecompressionStreamPrototype = DecompressionStream.prototype;

export { CompressionStream, DecompressionStream };
