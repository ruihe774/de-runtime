// Copyright 2018-2026 the Deno authors. MIT license.

import { core, primordials } from "ext:core/mod.js";
import { op_fs_events_open, op_fs_events_poll } from "ext:core/ops";
const { BadResourcePrototype, InterruptedPrototype } = core;
const {
  ArrayIsArray,
  ObjectFreeze,
  ObjectPrototypeIsPrototypeOf,
  ObjectSetPrototypeOf,
  PromiseResolve,
  SymbolAsyncIterator,
  SymbolDispose,
} = primordials;

const DEFAULT_WATCH_OPTIONS = ObjectFreeze(
  ObjectSetPrototypeOf({ recursive: true }, null),
);

interface WatchOptions {
  recursive?: boolean;
  ignore?: string | string[];
}

interface FsEvent {
  kind: "any" | "access" | "create" | "modify" | "rename" | "remove" | "other";
  paths: string[];
  flag: "rescan" | null | undefined;
}

class FsWatcher {
  #rid = 0;
  #promise!: Promise<FsEvent | null>;
  #closed = false;

  constructor(paths: string[], options: WatchOptions) {
    // `recursive` defaults to true even when other options are provided, so
    // `watchFs(path, { ignore })` keeps watching subdirectories.
    const { recursive = true, ignore } = options;
    const ignorePaths =
      ignore === undefined ? [] : ArrayIsArray(ignore) ? ignore : [ignore];
    this.#rid = op_fs_events_open(recursive, ignorePaths, paths);
  }

  unref() {
    core.unrefOpPromise(this.#promise);
  }

  ref() {
    core.refOpPromise(this.#promise);
  }

  async next() {
    if (this.#closed) {
      return { value: undefined, done: true };
    }
    try {
      this.#promise = op_fs_events_poll(this.#rid) as Promise<FsEvent | null>;
      const value = await this.#promise;
      return value ? { value, done: false } : { value: undefined, done: true };
    } catch (error) {
      if (ObjectPrototypeIsPrototypeOf(BadResourcePrototype, error as object)) {
        this.#closed = true;
        return { value: undefined, done: true };
      } else if (
        ObjectPrototypeIsPrototypeOf(InterruptedPrototype, error as object)
      ) {
        return { value: undefined, done: true };
      }
      throw error;
    }
  }

  return(value: unknown) {
    this.#close();
    return PromiseResolve({ value, done: true });
  }

  close() {
    this.#close();
  }

  [SymbolAsyncIterator]() {
    return this;
  }

  [SymbolDispose]() {
    this.#close();
  }

  #close() {
    if (!this.#closed) {
      this.#closed = true;
      core.tryClose(this.#rid);
    }
  }
}

function watchFs(
  paths: string | string[],
  options: WatchOptions = DEFAULT_WATCH_OPTIONS,
) {
  return new FsWatcher(ArrayIsArray(paths) ? paths : [paths], options);
}

export { watchFs };
