// Copyright 2018-2026 the Deno authors. MIT license.

import { core, primordials } from "ext:core/mod.js";
import {
  op_fs_chdir,
  op_fs_chmod_async,
  op_fs_chmod_sync,
  op_fs_chown_async,
  op_fs_chown_sync,
  op_fs_copy_file_async,
  op_fs_copy_file_sync,
  op_fs_cwd,
  op_fs_fchmod_async,
  op_fs_fchmod_sync,
  op_fs_fchown_async,
  op_fs_fchown_sync,
  op_fs_file_stat_async,
  op_fs_file_stat_sync,
  op_fs_file_sync_async,
  op_fs_file_sync_data_async,
  op_fs_file_sync_data_sync,
  op_fs_file_sync_sync,
  op_fs_file_truncate_async,
  op_fs_flock_async,
  op_fs_flock_sync,
  op_fs_flock_try_async,
  op_fs_flock_try_sync,
  op_fs_ftruncate_sync,
  op_fs_funlock_async,
  op_fs_funlock_sync,
  op_fs_futime_async,
  op_fs_futime_sync,
  op_fs_link_async,
  op_fs_link_sync,
  op_fs_lstat_async,
  op_fs_lstat_sync,
  op_fs_make_temp_dir_async,
  op_fs_make_temp_dir_sync,
  op_fs_make_temp_file_async,
  op_fs_make_temp_file_sync,
  op_fs_mkdir_async,
  op_fs_mkdir_sync,
  op_fs_open_async,
  op_fs_open_sync,
  op_fs_read_dir_async,
  op_fs_read_dir_async_next,
  op_fs_read_dir_sync,
  op_fs_read_file_async,
  op_fs_read_file_sync,
  op_fs_read_file_text_async,
  op_fs_read_file_text_sync,
  op_fs_read_link_async,
  op_fs_read_link_sync,
  op_fs_realpath_async,
  op_fs_realpath_sync,
  op_fs_remove_async,
  op_fs_remove_sync,
  op_fs_rename_async,
  op_fs_rename_sync,
  op_fs_seek_async,
  op_fs_seek_sync,
  op_fs_stat_async,
  op_fs_stat_sync,
  op_fs_symlink_async,
  op_fs_symlink_sync,
  op_fs_truncate_async,
  op_fs_truncate_sync,
  op_fs_umask,
  op_fs_utime_async,
  op_fs_utime_sync,
  op_fs_write_file_async,
  op_fs_write_file_sync,
  op_set_raw,
} from "ext:core/ops";
const { isDate, internalRidSymbol, createCancelHandle } = core;
const {
  ArrayPrototypeFilter,
  ArrayPrototypeValues,
  Date,
  DatePrototypeGetTime,
  Error,
  Function,
  MathFloor,
  MathTrunc,
  Number,
  ObjectEntries,
  ObjectDefineProperty,
  ObjectFreeze,
  ObjectPrototypeIsPrototypeOf,
  ObjectSetPrototypeOf,
  ObjectValues,
  StringPrototypeSlice,
  StringPrototypeStartsWith,
  Symbol,
  SymbolAsyncIterator,
  SymbolDispose,
  TypeError,
  Uint32Array,
} = primordials;

const EMPTY_OPTIONS = ObjectFreeze(ObjectSetPrototypeOf({}, null));

import { read, readSync, write, writeSync } from "ext:deno_io/12_io.js";
import type { BufferSource } from "ext:deno_web/00_infra.js";
import * as abortSignal from "ext:deno_web/03_abort_signal.js";
import type { AbortSignal } from "ext:deno_web/03_abort_signal.js";
import * as streams from "ext:deno_web/06_streams.js";
import { pathFromURL } from "ext:deno_web/00_infra.js";

const fsFileConstructorKey = Symbol("Deno.internal.FsFile");

// Method keys of the fork's extended APIs, exposed as `Deno.x.symbols`. A
// symbol names an operation, not a class: another class that gains the same
// operation implements the same symbol.
const chmodSymbol = Symbol("Deno.x.symbols.chmod");
const chmodSyncSymbol = Symbol("Deno.x.symbols.chmodSync");
const chownSymbol = Symbol("Deno.x.symbols.chown");
const chownSyncSymbol = Symbol("Deno.x.symbols.chownSync");
const xSymbols = ObjectFreeze({
  __proto__: null,
  chmod: chmodSymbol,
  chmodSync: chmodSyncSymbol,
  chown: chownSymbol,
  chownSync: chownSyncSymbol,
});

type PathLike = Parameters<typeof pathFromURL>[0];
type Time = number | Date;

interface MakeTempOptions {
  dir?: string;
  prefix?: string;
  suffix?: string;
}

interface MkdirOptions {
  recursive?: boolean;
  mode?: number | undefined;
}

interface RemoveOptions {
  recursive?: boolean;
}

interface SymlinkOptions {
  type?: string;
}

interface OpenOptions {
  read?: boolean;
  write?: boolean;
  append?: boolean;
  truncate?: boolean;
  create?: boolean;
  createNew?: boolean;
  mode?: number | undefined;
}

interface ReadFileOptions {
  signal?: AbortSignal;
}

interface WriteFileOptions {
  append?: boolean;
  create?: boolean;
  createNew?: boolean;
  mode?: number | undefined;
  signal?: AbortSignal;
}

function chmodSync(path: PathLike, mode: number) {
  op_fs_chmod_sync(pathFromURL(path), mode);
}

async function chmod(path: PathLike, mode: number) {
  await op_fs_chmod_async(pathFromURL(path), mode);
}

function chownSync(path: PathLike, uid: number | null, gid: number | null) {
  op_fs_chown_sync(pathFromURL(path), uid, gid);
}

async function chown(path: PathLike, uid: number | null, gid: number | null) {
  await op_fs_chown_async(pathFromURL(path), uid, gid);
}

function copyFileSync(fromPath: PathLike, toPath: PathLike) {
  op_fs_copy_file_sync(pathFromURL(fromPath), pathFromURL(toPath));
}

async function copyFile(fromPath: PathLike, toPath: PathLike) {
  await op_fs_copy_file_async(pathFromURL(fromPath), pathFromURL(toPath));
}

function cwd() {
  return op_fs_cwd();
}

function chdir(directory: PathLike) {
  op_fs_chdir(pathFromURL(directory));
}

function makeTempDirSync(options: MakeTempOptions = EMPTY_OPTIONS) {
  return op_fs_make_temp_dir_sync(options.dir, options.prefix, options.suffix);
}

function makeTempDir(options: MakeTempOptions = EMPTY_OPTIONS) {
  return op_fs_make_temp_dir_async(options.dir, options.prefix, options.suffix);
}

function makeTempFileSync(options: MakeTempOptions = EMPTY_OPTIONS) {
  return op_fs_make_temp_file_sync(options.dir, options.prefix, options.suffix);
}

function makeTempFile(options: MakeTempOptions = EMPTY_OPTIONS) {
  return op_fs_make_temp_file_async(
    options.dir,
    options.prefix,
    options.suffix,
  );
}

function mkdirSync(path: PathLike, options?: MkdirOptions) {
  op_fs_mkdir_sync(
    pathFromURL(path),
    options?.recursive ?? false,
    options?.mode,
  );
}

async function mkdir(path: PathLike, options?: MkdirOptions) {
  await op_fs_mkdir_async(
    pathFromURL(path),
    options?.recursive ?? false,
    options?.mode,
  );
}

interface DirEntry {
  name: string;
  isFile: boolean;
  isDirectory: boolean;
  isSymlink: boolean;
}

function readDirSync(path: PathLike): IteratorObject<DirEntry> {
  return ArrayPrototypeValues(
    op_fs_read_dir_sync(pathFromURL(path)) as DirEntry[],
  );
}

function readDir(path: PathLike): AsyncIterable<DirEntry> {
  const pathString = pathFromURL(path);
  return {
    [SymbolAsyncIterator as typeof Symbol.asyncIterator]() {
      let rid: number | undefined;
      let ridPromise: Promise<number> | undefined;
      let finished = false;
      let pending = false;
      async function getRid() {
        if (ridPromise === undefined) {
          ridPromise = op_fs_read_dir_async(pathString) as Promise<number>;
        }
        const resolved = await ridPromise;
        rid = resolved;
        return resolved;
      }
      return {
        async next(): Promise<IteratorResult<DirEntry>> {
          if (finished) {
            return { value: undefined, done: true };
          }
          // Decided here rather than by the op's lock: whether a concurrent
          // call still finds the previous read in flight depends on thread
          // scheduling.
          if (pending) {
            throw core.buildCustomError(
              "Busy",
              "Resource is unavailable because it is in use by a promise",
            );
          }
          pending = true;
          try {
            const currentRid = rid ?? (await getRid());
            const value = (await op_fs_read_dir_async_next(
              currentRid,
            )) as DirEntry | null;
            if (value === null) {
              finished = true;
              core.close(currentRid);
              return { value: undefined, done: true };
            }
            return { value, done: false };
          } finally {
            pending = false;
          }
        },
        async return(value?: unknown): Promise<IteratorResult<DirEntry>> {
          if (finished) {
            return { value, done: true };
          }
          finished = true;
          if (ridPromise !== undefined) {
            core.close(rid ?? (await getRid()));
          }
          return { value, done: true };
        },
        [SymbolAsyncIterator]() {
          return this;
        },
      };
    },
  };
}

function readLinkSync(path: PathLike) {
  return op_fs_read_link_sync(pathFromURL(path));
}

function readLink(path: PathLike) {
  return op_fs_read_link_async(pathFromURL(path));
}

function realPathSync(path: PathLike) {
  return op_fs_realpath_sync(pathFromURL(path));
}

function realPath(path: PathLike) {
  return op_fs_realpath_async(pathFromURL(path));
}

function removeSync(path: PathLike, options: RemoveOptions = EMPTY_OPTIONS) {
  op_fs_remove_sync(pathFromURL(path), !!options.recursive);
}

async function remove(path: PathLike, options: RemoveOptions = EMPTY_OPTIONS) {
  await op_fs_remove_async(pathFromURL(path), !!options.recursive);
}

function renameSync(oldpath: PathLike, newpath: PathLike) {
  op_fs_rename_sync(pathFromURL(oldpath), pathFromURL(newpath));
}

async function rename(oldpath: PathLike, newpath: PathLike) {
  await op_fs_rename_async(pathFromURL(oldpath), pathFromURL(newpath));
}

// Extract the FsStat object from the encoded buffer.
// See `runtime/ops/fs.rs` for the encoder.
//
// This is not a general purpose decoder. There are 5 types:
//
// 1. date
//  offset += 4
//  1/0 | extra padding | high u32 | low u32
//  if date[0] == 1, new Date(u64) else null
//
// 2. bool
//  offset += 2
//  1/0 | extra padding
//
// 3. u64
//  offset += 2
//  high u32 | low u32
//
// 4. ?u64 converts a zero u64 value to JS null on Windows.
//    ?bool converts a false bool value to JS null on Windows.
//
// 5. !u64 persists the u64 value even if it's zero,
//    only if the corresponding "_set" field is set to true.
//    Unlike ?u64, this is OS agnostic.
//    offset += 4
//    1/0 | extra padding | high u32 | low u32
//    if value[0] == 1, u64 else null
//
/** What `stat` returns (`Deno.FileInfo`). */
interface FileInfo {
  isFile: boolean;
  isDirectory: boolean;
  isSymlink: boolean;
  size: number;
  mtime: Date | null;
  atime: Date | null;
  birthtime: Date | null;
  ctime: Date | null;
  dev: number;
  ino: number | null;
  mode: number;
  nlink: number | null;
  uid: number | null;
  gid: number | null;
  rdev: number | null;
  blksize: number | null;
  blocks: number | null;
  isBlockDevice: boolean | null;
  isCharDevice: boolean | null;
  isFifo: boolean | null;
  isSocket: boolean | null;
}

function createByteStruct(
  types: Record<string, string>,
): [(view: Uint32Array) => FileInfo, Uint32Array] {
  // types can be "date", "bool" or "u64".
  let offset = 0;
  let str =
    'const unix = Deno.build.os === "darwin" || Deno.build.os === "linux" || Deno.build.os === "android" || Deno.build.os === "openbsd" || Deno.build.os === "freebsd";' +
    // Two's-complement inversion avoids float64 precision loss near 2^64.
    " const readI64Ms = (lo, hi) => hi < 2147483648 ? lo + hi * 4294967296 : -((~hi >>> 0) * 4294967296 + (~lo >>> 0) + 1);" +
    " return {";
  const typeEntries = ObjectEntries(types);
  for (let i = 0; i < typeEntries.length; ++i) {
    let { 0: name, 1: type } = typeEntries[i]!;

    const optionalLoose = StringPrototypeStartsWith(type, "?");
    const optionalStrict = StringPrototypeStartsWith(type, "!");
    if (optionalLoose || optionalStrict) type = StringPrototypeSlice(type, 1);

    if (type == "u64") {
      if (!optionalLoose && !optionalStrict) {
        str += `${name}: view[${offset}] + view[${offset + 1}] * 2**32,`;
      } else if (optionalLoose) {
        str += `${name}: (unix ? (view[${offset}] + view[${
          offset + 1
        }] * 2**32) : (view[${offset}] + view[${
          offset + 1
        }] * 2**32) || null),`;
      } else {
        str += `${name}: (view[${offset}] === 1 ? (view[${offset + 2}] + view[${
          offset + 3
        }] * 2**32) : null),`;
        offset += 2;
      }
    } else if (type == "date") {
      str += `${name}: view[${offset}] === 0 ? null : new Date(readI64Ms(view[${
        offset + 2
      }], view[${offset + 3}])),`;
      offset += 2;
    } else {
      if (!optionalLoose) {
        str += `${name}: !!(view[${offset}] + view[${offset + 1}] * 2**32),`;
      } else {
        str += `${name}: (unix ? !!((view[${offset}] + view[${
          offset + 1
        }] * 2**32)) : !!((view[${offset}] + view[${
          offset + 1
        }] * 2**32)) || null),`;
      }
    }
    offset += 2;
  }
  str += "};";
  // ...so you don't like eval huh? don't worry, it only executes during snapshot :)
  return [
    // eslint-disable-next-line @typescript-eslint/no-implied-eval -- runs at snapshot build time only
    new Function("view", str) as (view: Uint32Array) => FileInfo,
    new Uint32Array(offset),
  ];
}

const { 0: statStruct, 1: statBuf } = createByteStruct({
  isFile: "bool",
  isDirectory: "bool",
  isSymlink: "bool",
  size: "u64",
  mtime: "date",
  atime: "date",
  birthtime: "date",
  ctime: "date",
  dev: "u64",
  ino: "!u64",
  mode: "u64",
  nlink: "!u64",
  uid: "?u64",
  gid: "?u64",
  rdev: "?u64",
  blksize: "?u64",
  blocks: "!u64",
  isBlockDevice: "?bool",
  isCharDevice: "?bool",
  isFifo: "?bool",
  isSocket: "?bool",
});

// Shape of Rust's `SerializableStat` (ext/fs/ops.rs), as serialized by the
// stat ops (the `u64`/`i64` fields arrive as numbers).
interface SerializableStat {
  isFile: boolean;
  isDirectory: boolean;
  isSymlink: boolean;
  size: number;
  mtimeSet: boolean;
  mtime: number;
  atimeSet: boolean;
  atime: number;
  birthtimeSet: boolean;
  birthtime: number;
  ctimeSet: boolean;
  ctime: number;
  dev: number;
  inoSet: boolean;
  ino: number;
  mode: number;
  nlinkSet: boolean;
  nlink: number;
  uid: number;
  gid: number;
  rdev: number;
  blksize: number;
  blocksSet: boolean;
  blocks: number;
  isBlockDevice: boolean;
  isCharDevice: boolean;
  isFifo: boolean;
  isSocket: boolean;
}

function parseFileInfo(response: SerializableStat): FileInfo {
  const unix =
    core.build.os === "darwin" ||
    core.build.os === "linux" ||
    core.build.os === "android" ||
    core.build.os === "freebsd" ||
    core.build.os === "openbsd";
  return {
    isFile: response.isFile,
    isDirectory: response.isDirectory,
    isSymlink: response.isSymlink,
    size: response.size,
    mtime: response.mtimeSet === true ? new Date(Number(response.mtime)) : null,
    atime: response.atimeSet === true ? new Date(Number(response.atime)) : null,
    birthtime:
      response.birthtimeSet === true ? new Date(response.birthtime) : null,
    ctime: response.ctimeSet === true ? new Date(Number(response.ctime)) : null,
    dev: response.dev,
    mode: response.mode,
    ino: response.inoSet ? Number(response.ino) : null,
    nlink: response.nlinkSet ? response.nlink : null,
    uid: unix ? response.uid : null,
    gid: unix ? response.gid : null,
    rdev: unix ? response.rdev : null,
    blksize: unix ? response.blksize : null,
    blocks: response.blocksSet ? response.blocks : null,
    isBlockDevice: unix ? response.isBlockDevice : null,
    isCharDevice: unix ? response.isCharDevice : null,
    isFifo: unix ? response.isFifo : null,
    isSocket: unix ? response.isSocket : null,
  };
}

async function lstat(path: PathLike) {
  const res = (await op_fs_lstat_async(pathFromURL(path))) as SerializableStat;
  return parseFileInfo(res);
}

function lstatSync(path: PathLike) {
  op_fs_lstat_sync(pathFromURL(path), statBuf);
  return statStruct(statBuf);
}

async function stat(path: PathLike) {
  const res = (await op_fs_stat_async(pathFromURL(path))) as SerializableStat;
  return parseFileInfo(res);
}

function statSync(path: PathLike) {
  op_fs_stat_sync(pathFromURL(path), statBuf);
  return statStruct(statBuf);
}

function coerceLen(len?: number | null) {
  if (len == null || len < 0) {
    return 0;
  }
  return len;
}

function truncateSync(path: string, len?: number | null) {
  op_fs_truncate_sync(path, coerceLen(len));
}

async function truncate(path: string, len?: number | null) {
  await op_fs_truncate_async(path, coerceLen(len));
}

function umask(mask?: number) {
  return op_fs_umask(mask);
}

function linkSync(oldpath: string, newpath: string) {
  op_fs_link_sync(oldpath, newpath);
}

async function link(oldpath: string, newpath: string) {
  await op_fs_link_async(oldpath, newpath);
}

function toUnixTimeFromEpoch(value: Time): [number, number] {
  // Use floor (not trunc) when splitting into seconds + nanoseconds so the
  // nanosecond remainder is always non-negative, even for timestamps before
  // the Unix epoch. The op receives nanoseconds as a u32, so a negative
  // remainder would wrap around and corrupt the stored time.
  if (isDate(value)) {
    const time = DatePrototypeGetTime(value);
    const seconds = MathFloor(time / 1e3);
    const nanoseconds = MathTrunc(time - seconds * 1e3) * 1e6;

    return [seconds, nanoseconds];
  }

  const seconds = MathFloor(value);
  const nanoseconds = MathTrunc(value * 1e3 - seconds * 1e3) * 1e6;

  return [seconds, nanoseconds];
}

function utimeSync(path: PathLike, atime: Time, mtime: Time) {
  const { 0: atimeSec, 1: atimeNsec } = toUnixTimeFromEpoch(atime);
  const { 0: mtimeSec, 1: mtimeNsec } = toUnixTimeFromEpoch(mtime);
  op_fs_utime_sync(pathFromURL(path), atimeSec, atimeNsec, mtimeSec, mtimeNsec);
}

async function utime(path: PathLike, atime: Time, mtime: Time) {
  const { 0: atimeSec, 1: atimeNsec } = toUnixTimeFromEpoch(atime);
  const { 0: mtimeSec, 1: mtimeNsec } = toUnixTimeFromEpoch(mtime);
  await op_fs_utime_async(
    pathFromURL(path),
    atimeSec,
    atimeNsec,
    mtimeSec,
    mtimeNsec,
  );
}

function symlinkSync(
  oldpath: PathLike,
  newpath: PathLike,
  options?: SymlinkOptions,
) {
  op_fs_symlink_sync(pathFromURL(oldpath), pathFromURL(newpath), options?.type);
}

async function symlink(
  oldpath: PathLike,
  newpath: PathLike,
  options?: SymlinkOptions,
) {
  await op_fs_symlink_async(
    pathFromURL(oldpath),
    pathFromURL(newpath),
    options?.type,
  );
}

function openSync(path: PathLike, options?: OpenOptions) {
  if (options) checkOpenOptions(options);
  const rid = op_fs_open_sync(pathFromURL(path), options);

  return new FsFile(rid, fsFileConstructorKey);
}

async function open(path: PathLike, options?: OpenOptions) {
  if (options) checkOpenOptions(options);
  const rid = await op_fs_open_async(pathFromURL(path), options);

  return new FsFile(rid, fsFileConstructorKey);
}

function createSync(path: PathLike) {
  return openSync(path, {
    read: true,
    write: true,
    truncate: true,
    create: true,
  });
}

function create(path: PathLike) {
  return open(path, {
    read: true,
    write: true,
    truncate: true,
    create: true,
  });
}

class FsFile {
  #rid = 0;

  #readable: streams.ReadableStream<Uint8Array> | undefined;
  #writable: streams.WritableStream | undefined;

  constructor(rid: number, symbol: unknown) {
    ObjectDefineProperty(this, internalRidSymbol, {
      __proto__: null,
      enumerable: false,
      value: rid,
    });
    this.#rid = rid;
    if (!symbol || symbol !== fsFileConstructorKey) {
      throw new TypeError(
        "'Deno.FsFile' cannot be constructed, use 'Deno.open()' or 'Deno.openSync()' instead",
      );
    }
  }

  write(p: Uint8Array) {
    return write(this.#rid, p);
  }

  writeSync(p: Uint8Array) {
    return writeSync(this.#rid, p);
  }

  truncate(len?: number | null) {
    return op_fs_file_truncate_async(this.#rid, coerceLen(len));
  }

  truncateSync(len?: number | null) {
    return op_fs_ftruncate_sync(this.#rid, coerceLen(len));
  }

  read(p: BufferSource) {
    return read(this.#rid, p);
  }

  readSync(p: BufferSource) {
    return readSync(this.#rid, p);
  }

  seek(offset: number | bigint, whence: number) {
    return op_fs_seek_async(this.#rid, offset, whence);
  }

  seekSync(offset: number | bigint, whence: number) {
    return op_fs_seek_sync(this.#rid, offset, whence);
  }

  async stat() {
    return parseFileInfo(
      (await op_fs_file_stat_async(this.#rid)) as SerializableStat,
    );
  }

  statSync() {
    op_fs_file_stat_sync(this.#rid, statBuf);
    return statStruct(statBuf);
  }

  async syncData() {
    await op_fs_file_sync_data_async(this.#rid);
  }

  syncDataSync() {
    op_fs_file_sync_data_sync(this.#rid);
  }

  close() {
    core.close(this.#rid);
  }

  get readable() {
    if (this.#readable === undefined) {
      this.#readable = streams.readableStreamForRid(this.#rid);
    }
    return this.#readable;
  }

  get writable() {
    if (this.#writable === undefined) {
      this.#writable = streams.writableStreamForRid(
        this.#rid,
        true,
        undefined,
        { bufferSize: 64 * 1024 },
      );
    }
    return this.#writable;
  }

  async sync() {
    await op_fs_file_sync_async(this.#rid);
  }

  syncSync() {
    op_fs_file_sync_sync(this.#rid);
  }

  async utime(atime: Time, mtime: Time) {
    const { 0: atimeSec, 1: atimeNsec } = toUnixTimeFromEpoch(atime);
    const { 0: mtimeSec, 1: mtimeNsec } = toUnixTimeFromEpoch(mtime);
    await op_fs_futime_async(
      this.#rid,
      atimeSec,
      atimeNsec,
      mtimeSec,
      mtimeNsec,
    );
  }

  utimeSync(atime: Time, mtime: Time) {
    const { 0: atimeSec, 1: atimeNsec } = toUnixTimeFromEpoch(atime);
    const { 0: mtimeSec, 1: mtimeNsec } = toUnixTimeFromEpoch(mtime);
    op_fs_futime_sync(this.#rid, atimeSec, atimeNsec, mtimeSec, mtimeNsec);
  }

  isTerminal() {
    return core.isTerminal(this.#rid);
  }

  setRaw(mode: boolean, options: { cbreak?: boolean } = EMPTY_OPTIONS) {
    const cbreak = !!(options.cbreak ?? false);
    op_set_raw(this.#rid, mode, cbreak);
  }

  lockSync(exclusive: boolean = false) {
    op_fs_flock_sync(this.#rid, exclusive);
  }

  async lock(exclusive: boolean = false) {
    await op_fs_flock_async(this.#rid, exclusive);
  }

  tryLockSync(exclusive: boolean = false) {
    return op_fs_flock_try_sync(this.#rid, exclusive);
  }

  async tryLock(exclusive: boolean = false) {
    return await op_fs_flock_try_async(this.#rid, exclusive);
  }

  unlockSync() {
    op_fs_funlock_sync(this.#rid);
  }

  async unlock() {
    await op_fs_funlock_async(this.#rid);
  }

  [chmodSyncSymbol](mode: number) {
    op_fs_fchmod_sync(this.#rid, mode);
  }

  async [chmodSymbol](mode: number) {
    await op_fs_fchmod_async(this.#rid, mode);
  }

  [chownSyncSymbol](uid: number | null, gid: number | null) {
    op_fs_fchown_sync(this.#rid, uid, gid);
  }

  async [chownSymbol](uid: number | null, gid: number | null) {
    await op_fs_fchown_async(this.#rid, uid, gid);
  }

  [SymbolDispose]() {
    core.tryClose(this.#rid);
  }
}

function checkOpenOptions(options: OpenOptions) {
  if (
    ArrayPrototypeFilter(ObjectValues(options), (val: unknown) => val === true)
      .length === 0
  ) {
    throw new Error("'options' requires at least one option to be true");
  }

  if (options.truncate && !options.write) {
    throw new Error("'truncate' option requires 'write' to be true");
  }

  const createOrCreateNewWithoutWriteOrAppend =
    (options.create || options.createNew) && !(options.write || options.append);

  if (createOrCreateNewWithoutWriteOrAppend) {
    throw new Error(
      "'create' or 'createNew' options require 'write' or 'append' to be true",
    );
  }
}

function readFileSync(path: PathLike) {
  return op_fs_read_file_sync(pathFromURL(path));
}

async function readFile(path: PathLike, options?: ReadFileOptions) {
  let cancelRid: number | undefined;
  let abortHandler: (() => void) | undefined;
  if (options?.signal) {
    options.signal.throwIfAborted();
    const handle = createCancelHandle();
    cancelRid = handle;
    abortHandler = () => core.tryClose(handle);
    options.signal[abortSignal.add](abortHandler);
  }

  try {
    const read = await op_fs_read_file_async(pathFromURL(path), cancelRid);
    return read;
  } finally {
    if (options?.signal) {
      options.signal[abortSignal.remove](abortHandler!);

      // always throw the abort error when aborted
      options.signal.throwIfAborted();
    }
  }
}

function readTextFileSync(path: PathLike) {
  return op_fs_read_file_text_sync(pathFromURL(path));
}

async function readTextFile(path: PathLike, options?: ReadFileOptions) {
  let cancelRid: number | undefined;
  let abortHandler: (() => void) | undefined;
  if (options?.signal) {
    options.signal.throwIfAborted();
    const handle = createCancelHandle();
    cancelRid = handle;
    abortHandler = () => core.tryClose(handle);
    options.signal[abortSignal.add](abortHandler);
  }

  try {
    const read = await op_fs_read_file_text_async(pathFromURL(path), cancelRid);
    return read;
  } finally {
    if (options?.signal) {
      options.signal[abortSignal.remove](abortHandler!);

      // always throw the abort error when aborted
      options.signal.throwIfAborted();
    }
  }
}

function writeFileSync(
  path: PathLike,
  data: Uint8Array,
  options: WriteFileOptions = EMPTY_OPTIONS,
) {
  options.signal?.throwIfAborted();
  op_fs_write_file_sync(
    pathFromURL(path),
    options.mode,
    options.append ?? false,
    options.create ?? true,
    options.createNew ?? false,
    data,
  );
}

async function writeFile(
  path: PathLike,
  data: Uint8Array | streams.ReadableStream<Uint8Array>,
  options: WriteFileOptions = EMPTY_OPTIONS,
) {
  let cancelRid: number | undefined;
  let abortHandler: (() => void) | undefined;
  if (options.signal) {
    options.signal.throwIfAborted();
    const handle = createCancelHandle();
    cancelRid = handle;
    abortHandler = () => core.tryClose(handle);
    options.signal[abortSignal.add](abortHandler);
  }
  try {
    if (ObjectPrototypeIsPrototypeOf(streams.ReadableStreamPrototype, data)) {
      const file = await open(path, {
        mode: options.mode,
        append: options.append ?? false,
        create: options.create ?? true,
        createNew: options.createNew ?? false,
        truncate: !(options.append ?? false),
        write: true,
      });
      await (data as streams.ReadableStream<Uint8Array>).pipeTo(file.writable, {
        signal: options.signal,
      });
    } else {
      await op_fs_write_file_async(
        pathFromURL(path),
        options.mode,
        options.append ?? false,
        options.create ?? true,
        options.createNew ?? false,
        data as Uint8Array,
        cancelRid,
      );
    }
  } finally {
    if (options.signal) {
      options.signal[abortSignal.remove](abortHandler!);

      // always throw the abort error when aborted
      options.signal.throwIfAborted();
    }
  }
}

function writeTextFileSync(
  path: PathLike,
  data: string,
  options: WriteFileOptions | undefined = undefined,
) {
  const encoder = new TextEncoder();
  return writeFileSync(path, encoder.encode(data), options);
}

function writeTextFile(
  path: PathLike,
  data: string | streams.ReadableStream<string>,
  options: WriteFileOptions | undefined = undefined,
) {
  if (ObjectPrototypeIsPrototypeOf(streams.ReadableStreamPrototype, data)) {
    return writeFile(
      path,
      (data as streams.ReadableStream<string>).pipeThrough(
        new TextEncoderStream(),
      ),
      options,
    );
  } else {
    const encoder = new TextEncoder();
    return writeFile(path, encoder.encode(data as string), options);
  }
}

export {
  chdir,
  chmod,
  chmodSync,
  chown,
  chownSync,
  copyFile,
  copyFileSync,
  create,
  createSync,
  cwd,
  FsFile,
  fsFileConstructorKey,
  link,
  linkSync,
  lstat,
  lstatSync,
  makeTempDir,
  makeTempDirSync,
  makeTempFile,
  makeTempFileSync,
  mkdir,
  mkdirSync,
  open,
  openSync,
  readDir,
  readDirSync,
  readFile,
  readFileSync,
  readLink,
  readLinkSync,
  readTextFile,
  readTextFileSync,
  realPath,
  realPathSync,
  remove,
  removeSync,
  rename,
  renameSync,
  stat,
  statSync,
  symlink,
  symlinkSync,
  truncate,
  truncateSync,
  umask,
  utime,
  utimeSync,
  writeFile,
  writeFileSync,
  writeTextFile,
  writeTextFileSync,
  xSymbols,
};
