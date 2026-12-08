// Copyright 2018-2026 the Deno authors. MIT license.

import { core, primordials } from "ext:core/mod.js";
import {
  op_net_listen_udp,
  op_net_listen_unixpacket,
  op_runtime_cpu_usage,
  op_runtime_memory_usage,
} from "ext:core/ops";

import * as timers from "ext:deno_web/02_timers.js";
import * as httpClient from "ext:deno_fetch/22_http_client.js";
import * as console from "ext:deno_web/01_console.js";
import * as net from "ext:deno_net/01_net.js";
import * as tls from "ext:deno_net/02_tls.js";
import * as serveMod from "ext:deno_http/00_serve.js";
import * as httpMod from "ext:deno_http/01_http.js";
import * as websocketMod from "ext:deno_http/02_websocket.js";
import * as errors from "ext:runtime/01_errors.js";
import * as version from "ext:runtime/01_version.js";
import * as permissions from "ext:runtime/10_permissions.js";
import * as io from "ext:deno_io/12_io.js";
import * as fs from "ext:deno_fs/30_fs.js";
import * as workers from "ext:runtime/11_workers.js";
import {
  adler32,
  CryptoHasher,
  crc32,
  timingSafeEqual,
} from "ext:deno_crypto/00_crypto.js";
import * as os from "ext:deno_os/30_os.js";
import * as fsEvents from "ext:runtime/40_fs_events.js";
import * as processMod from "ext:deno_process/40_process.js";
import * as signals from "ext:deno_os/40_signals.js";
import * as tty from "ext:runtime/40_tty.js";
import { unstableIds } from "ext:deno_features/flags.js";

const {
  ObjectCreate,
  ObjectDefineProperty,
  ObjectFreeze,
  Float64Array,
  ArrayBufferIsView,
  DataViewPrototypeGetBuffer,
  DataViewPrototypeGetByteLength,
  DataViewPrototypeGetByteOffset,
  Symbol,
  TypeError,
  TypedArrayPrototypeGetBuffer,
  TypedArrayPrototypeGetByteLength,
  TypedArrayPrototypeGetByteOffset,
  Uint8Array,
} = primordials;

// V8 ValueSerializer wire format.
function serialize(value: unknown): Uint8Array<ArrayBuffer> {
  return core.serialize(value) as Uint8Array<ArrayBuffer>;
}

function deserialize(value: ArrayBufferLike | ArrayBufferView): unknown {
  let bytes: Uint8Array;
  if (core.isTypedArray(value)) {
    bytes = new Uint8Array(
      TypedArrayPrototypeGetBuffer(value as Uint8Array),
      TypedArrayPrototypeGetByteOffset(value as Uint8Array),
      TypedArrayPrototypeGetByteLength(value as Uint8Array),
    );
  } else if (ArrayBufferIsView(value)) {
    // The only other view is a DataView.
    bytes = new Uint8Array(
      DataViewPrototypeGetBuffer(value as DataView),
      DataViewPrototypeGetByteOffset(value as DataView),
      DataViewPrototypeGetByteLength(value as DataView),
    );
  } else if (core.isAnyArrayBuffer(value)) {
    bytes = new Uint8Array(value);
  } else {
    throw new TypeError(
      "Deno.x.deserialize: argument must be an ArrayBuffer, SharedArrayBuffer, or ArrayBufferView",
    );
  }
  return core.deserialize(bytes);
}

// `Intl.v8BreakIterator` is non-standard, so 99_main.ts deletes it. This module is
// evaluated before that, so keep it reachable as `Intl[Deno.x.symbols.v8BreakIterator]`.
const v8BreakIteratorSymbol = Symbol("Deno.x.symbols.v8BreakIterator");
const v8BreakIterator = (Intl as unknown as { v8BreakIterator?: unknown })
  .v8BreakIterator;
if (v8BreakIterator !== undefined) {
  ObjectDefineProperty(Intl, v8BreakIteratorSymbol, {
    __proto__: null,
    value: v8BreakIterator,
    writable: true,
    enumerable: false,
    configurable: true,
  });
}

import * as quicMod from "ext:deno_net/03_quic.js";
import * as webTransportMod from "ext:deno_web/webtransport.js";

// the out buffer for `cpuUsage` and `memoryUsage`
const usageBuffer = new Float64Array(4);

const denoNs = {
  Process: undefined,
  run: undefined,
  isatty: tty.isatty,
  writeFileSync: fs.writeFileSync,
  writeFile: fs.writeFile,
  writeTextFileSync: fs.writeTextFileSync,
  writeTextFile: fs.writeTextFile,
  readTextFile: fs.readTextFile,
  readTextFileSync: fs.readTextFileSync,
  readFile: fs.readFile,
  readFileSync: fs.readFileSync,
  watchFs: fsEvents.watchFs,
  chmodSync: fs.chmodSync,
  chmod: fs.chmod,
  chown: fs.chown,
  chownSync: fs.chownSync,
  copyFileSync: fs.copyFileSync,
  cwd: fs.cwd,
  makeTempDirSync: fs.makeTempDirSync,
  makeTempDir: fs.makeTempDir,
  makeTempFileSync: fs.makeTempFileSync,
  makeTempFile: fs.makeTempFile,
  cpuUsage: () => {
    op_runtime_cpu_usage(usageBuffer);
    const { 0: system, 1: user } = usageBuffer;
    return {
      system,
      user,
    };
  },
  memoryUsage: () => {
    op_runtime_memory_usage(usageBuffer);
    const { 0: rss, 1: heapTotal, 2: heapUsed, 3: external } = usageBuffer;
    return {
      rss,
      heapTotal,
      heapUsed,
      external,
    };
  },
  mkdirSync: fs.mkdirSync,
  mkdir: fs.mkdir,
  chdir: fs.chdir,
  copyFile: fs.copyFile,
  readDirSync: fs.readDirSync,
  readDir: fs.readDir,
  readLinkSync: fs.readLinkSync,
  readLink: fs.readLink,
  realPathSync: fs.realPathSync,
  realPath: fs.realPath,
  removeSync: fs.removeSync,
  remove: fs.remove,
  renameSync: fs.renameSync,
  rename: fs.rename,
  version: version.version,
  build: core.build,
  statSync: fs.statSync,
  lstatSync: fs.lstatSync,
  stat: fs.stat,
  lstat: fs.lstat,
  truncateSync: fs.truncateSync,
  truncate: fs.truncate,
  errors: errors.errors,
  inspect: console.inspect,
  env: os.env,
  exit: os.exit,
  execPath: os.execPath,
  SeekMode: io.SeekMode,
  FsFile: fs.FsFile,
  open: fs.open,
  openSync: fs.openSync,
  create: fs.create,
  createSync: fs.createSync,
  stdin: io.stdin,
  stdout: io.stdout,
  stderr: io.stderr,
  connect: net.connect,
  listen: net.listen,
  loadavg: os.loadavg,
  connectTls: tls.connectTls,
  listenTls: tls.listenTls,
  startTls: tls.startTls,
  symlink: fs.symlink,
  symlinkSync: fs.symlinkSync,
  link: fs.link,
  linkSync: fs.linkSync,
  permissions: permissions.permissions,
  Permissions: permissions.Permissions,
  PermissionStatus: permissions.PermissionStatus,
  serveHttp: undefined,
  serve: undefined,
  resolveDns: net.resolveDns,
  upgradeWebSocket: undefined,
  utime: fs.utime,
  utimeSync: fs.utimeSync,
  kill: undefined,
  addSignalListener: signals.addSignalListener,
  removeSignalListener: signals.removeSignalListener,
  refTimer: timers.refTimer,
  unrefTimer: timers.unrefTimer,
  osRelease: os.osRelease,
  osUptime: os.osUptime,
  hostname: os.hostname,
  systemMemoryInfo: os.systemMemoryInfo,
  networkInterfaces: os.networkInterfaces,
  consoleSize: tty.consoleSize,
  gid: os.gid,
  uid: os.uid,
  Command: undefined,
  ChildProcess: undefined,
  spawn: undefined,
  spawnAndWait: undefined,
  spawnAndWaitSync: undefined,
  umask: fs.umask,
  HttpClient: httpClient.HttpClient,
  createHttpClient: httpClient.createHttpClient,
  // The fork's extended APIs (not in upstream Deno).
  x: ObjectFreeze({
    __proto__: null,
    symbols: ObjectFreeze({
      __proto__: null,
      chmod: fs.xSymbols.chmod,
      chmodSync: fs.xSymbols.chmodSync,
      chown: fs.xSymbols.chown,
      chownSync: fs.xSymbols.chownSync,
      v8BreakIterator: v8BreakIteratorSymbol,
      ref: workers.xSymbols.ref,
      unref: workers.xSymbols.unref,
    }),
    serialize,
    deserialize,
    crypto: ObjectFreeze({
      __proto__: null,
      CryptoHasher,
      timingSafeEqual,
    }),
    hash: ObjectFreeze({
      __proto__: null,
      crc32,
      adler32,
    }),
  }),
};

core.defineGlobalProperties(denoNs, {
  Process: core.propWritable(processMod.Process),
  run: core.propWritable(processMod.run),
  serveHttp: core.propWritable(httpMod.serveHttp),
  serve: core.propWritable(serveMod.serve),
  upgradeWebSocket: core.propWritable(websocketMod.upgradeWebSocket),
  kill: core.propWritable(processMod.kill),
  Command: core.propWritable(processMod.Command),
  ChildProcess: core.propWritable(processMod.ChildProcess),
  spawn: core.propWritable(processMod.spawn),
  spawnAndWait: core.propWritable(processMod.spawnAndWait),
  spawnAndWaitSync: core.propWritable(processMod.spawnAndWaitSync),
});

const denoNsUnstableById: Record<number, object> = ObjectCreate(null);

const netUnstable = {
  listenDatagram: net.createListenDatagram(
    op_net_listen_udp,
    op_net_listen_unixpacket,
  ),
};
denoNsUnstableById[unstableIds.net] = netUnstable;

core.defineGlobalProperties(netUnstable, {
  connectQuic: core.propWritable(quicMod.connectQuic),
  QuicEndpoint: core.propWritable(quicMod.QuicEndpoint),
  QuicBidirectionalStream: core.propWritable(quicMod.QuicBidirectionalStream),
  QuicConn: core.propWritable(quicMod.QuicConn),
  QuicListener: core.propWritable(quicMod.QuicListener),
  QuicReceiveStream: core.propWritable(quicMod.QuicReceiveStream),
  QuicSendStream: core.propWritable(quicMod.QuicSendStream),
  QuicIncoming: core.propWritable(quicMod.QuicIncoming),
  upgradeWebTransport: core.propWritable(webTransportMod.upgradeWebTransport),
});

// denoNsUnstableById[unstableIds.unsafeProto] = { __proto__: null }

// denoNsUnstableById[unstableIds.workerOptions] = { __proto__: null }

export { denoNs, denoNsUnstableById, unstableIds };
