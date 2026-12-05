// Copyright 2018-2026 the Deno authors. MIT license.

// Interfaces 100% copied from Go.
// Documentation liberally lifted from them too.
// Thank you! We love Go! <3

import { core, primordials } from "ext:core/mod.js";
import { op_set_raw } from "ext:core/ops";
const {
  Uint8Array,
  ArrayPrototypePush,
  ObjectFreeze,
  ObjectSetPrototypeOf,
  Symbol,
  TypedArrayPrototypeSubarray,
  TypedArrayPrototypeSet,
  TypedArrayPrototypeGetByteLength,
} = primordials;

const EMPTY_OPTIONS = ObjectFreeze(ObjectSetPrototypeOf({}, null));

import {
  bufferSourceAsUint8Array,
  bufferSourceByteLength,
} from "ext:deno_web/00_infra.js";
import type { BufferSource } from "ext:deno_web/00_infra.js";
import * as streams from "ext:deno_web/06_streams.js";
import type {
  ReadableStream,
  WritableStream,
} from "ext:deno_web/06_streams.js";

// Seek whence values.
// https://golang.org/pkg/io/#pkg-constants
const SeekMode = {
  0: "Start",
  1: "Current",
  2: "End",

  Start: 0,
  Current: 1,
  End: 2,
};

function readSync(rid: number, buffer: BufferSource): number | null {
  if (bufferSourceByteLength(buffer) === 0) return 0;
  const nread = core.readSync(rid, bufferSourceAsUint8Array(buffer));
  return nread === 0 ? null : nread;
}

async function read(rid: number, buffer: BufferSource): Promise<number | null> {
  if (bufferSourceByteLength(buffer) === 0) return 0;
  const nread = await core.read(rid, bufferSourceAsUint8Array(buffer));
  return nread === 0 ? null : nread;
}

function writeSync(rid: number, data: Uint8Array): number {
  return core.writeSync(rid, data);
}

function write(rid: number, data: Uint8Array): Promise<number> {
  return core.write(rid, data);
}

const READ_PER_ITER = 64 * 1024; // 64kb

async function readAll(r: {
  read(p: Uint8Array): Promise<number | null>;
}): Promise<Uint8Array> {
  const buffers: Uint8Array[] = [];

  while (true) {
    const buf = new Uint8Array(READ_PER_ITER);
    const read = await r.read(buf);
    if (typeof read == "number") {
      ArrayPrototypePush(buffers, TypedArrayPrototypeSubarray(buf, 0, read));
    } else {
      break;
    }
  }

  return concatBuffers(buffers);
}

function readAllSync(r: {
  readSync(p: Uint8Array): number | null;
}): Uint8Array {
  const buffers: Uint8Array[] = [];

  while (true) {
    const buf = new Uint8Array(READ_PER_ITER);
    const read = r.readSync(buf);
    if (typeof read == "number") {
      ArrayPrototypePush(buffers, TypedArrayPrototypeSubarray(buf, 0, read));
    } else {
      break;
    }
  }

  return concatBuffers(buffers);
}

function concatBuffers(buffers: Uint8Array[]): Uint8Array {
  let totalLen = 0;
  for (let i = 0; i < buffers.length; ++i) {
    totalLen += TypedArrayPrototypeGetByteLength(buffers[i]!);
  }

  const contents = new Uint8Array(totalLen);

  let n = 0;
  for (let i = 0; i < buffers.length; ++i) {
    const buf = buffers[i]!;
    TypedArrayPrototypeSet(contents, buf, n);
    n += TypedArrayPrototypeGetByteLength(buf);
  }

  return contents;
}

const STDIN_RID = 0;
const STDOUT_RID = 1;
const STDERR_RID = 2;

const REF = Symbol("REF");
const UNREF = Symbol("UNREF");

class Stdin {
  #rid = STDIN_RID;
  #ref = true;
  #readable: ReadableStream<Uint8Array> | undefined;
  #opPromise: Promise<number> | undefined;

  constructor() {}

  get rid() {
    return this.#rid;
  }

  async read(p: BufferSource): Promise<number | null> {
    if (bufferSourceByteLength(p) === 0) return 0;
    this.#opPromise = core.read(this.#rid, bufferSourceAsUint8Array(p));
    if (!this.#ref) {
      core.unrefOpPromise(this.#opPromise);
    }
    const nread = await this.#opPromise;
    return nread === 0 ? null : nread;
  }

  readSync(p: BufferSource): number | null {
    return readSync(this.#rid, p);
  }

  close() {
    core.tryClose(this.#rid);
  }

  get readable() {
    if (this.#readable === undefined) {
      this.#readable = streams.readableStreamForRid(this.#rid, false);
    }
    return this.#readable;
  }

  setRaw(mode: boolean, options: { cbreak?: boolean } = EMPTY_OPTIONS): void {
    const cbreak = !!(options.cbreak ?? false);
    op_set_raw(this.#rid, mode, cbreak);
  }

  isTerminal() {
    return core.isTerminal(this.#rid);
  }

  [REF]() {
    this.#ref = true;
    if (this.#opPromise) {
      core.refOpPromise(this.#opPromise);
    }
  }

  [UNREF]() {
    this.#ref = false;
    if (this.#opPromise) {
      core.unrefOpPromise(this.#opPromise);
    }
  }
}

class Stdout {
  #rid = STDOUT_RID;
  #writable: WritableStream<Uint8Array> | undefined;

  constructor() {}

  get rid() {
    return this.#rid;
  }

  write(p: Uint8Array): Promise<number> {
    return write(this.#rid, p);
  }

  writeSync(p: Uint8Array): number {
    return writeSync(this.#rid, p);
  }

  close() {
    core.close(this.#rid);
  }

  get writable() {
    if (this.#writable === undefined) {
      this.#writable = streams.writableStreamForRid(this.#rid);
    }
    return this.#writable;
  }

  isTerminal() {
    return core.isTerminal(this.#rid);
  }
}

class Stderr {
  #rid = STDERR_RID;
  #writable: WritableStream<Uint8Array> | undefined;

  constructor() {}

  get rid() {
    return this.#rid;
  }

  write(p: Uint8Array): Promise<number> {
    return write(this.#rid, p);
  }

  writeSync(p: Uint8Array): number {
    return writeSync(this.#rid, p);
  }

  close() {
    core.close(this.#rid);
  }

  get writable() {
    if (this.#writable === undefined) {
      this.#writable = streams.writableStreamForRid(this.#rid);
    }
    return this.#writable;
  }

  isTerminal() {
    return core.isTerminal(this.#rid);
  }
}

const stdin = new Stdin();
const stdout = new Stdout();
const stderr = new Stderr();

export {
  read,
  readAll,
  readAllSync,
  readSync,
  REF,
  SeekMode,
  Stderr,
  stderr,
  STDERR_RID,
  stdin,
  STDIN_RID,
  Stdout,
  stdout,
  STDOUT_RID,
  UNREF,
  write,
  writeSync,
};
