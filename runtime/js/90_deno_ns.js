// Copyright 2018-2026 the Deno authors. MIT license.

import { core, primordials } from "ext:core/mod.js";
import {
  op_net_listen_udp,
  op_net_listen_unixpacket,
  op_runtime_cpu_usage,
  op_runtime_memory_usage,
} from "ext:core/ops";

const timers = core.loadExtScript("ext:deno_web/02_timers.js");
const httpClient = core.loadExtScript("ext:deno_fetch/22_http_client.js");
const console = core.loadExtScript("ext:deno_web/01_console.js");
const net = core.loadExtScript("ext:deno_net/01_net.js");
const tls = core.loadExtScript("ext:deno_net/02_tls.js");
const serveMod = core.loadExtScript("ext:deno_http/00_serve.ts");
const httpMod = core.loadExtScript("ext:deno_http/01_http.js");
const websocketMod = core.loadExtScript("ext:deno_http/02_websocket.ts");
const errors = core.loadExtScript("ext:runtime/01_errors.js");
const version = core.loadExtScript("ext:runtime/01_version.ts");
const permissions = core.loadExtScript("ext:runtime/10_permissions.js");
const io = core.loadExtScript("ext:deno_io/12_io.js");
const fs = core.loadExtScript("ext:deno_fs/30_fs.js");
const os = core.loadExtScript("ext:deno_os/30_os.js");
const fsEvents = core.loadExtScript("ext:runtime/40_fs_events.js");
const processMod = core.loadExtScript("ext:deno_process/40_process.js");
const signals = core.loadExtScript("ext:deno_os/40_signals.js");
const tty = core.loadExtScript("ext:runtime/40_tty.js");
import { unstableIds } from "ext:deno_features/flags.js";

const { ObjectFreeze, Float64Array } = primordials;

const quicMod = core.loadExtScript("ext:deno_net/03_quic.js");
const webTransportMod = core.loadExtScript("ext:deno_web/webtransport.js");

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
    const {
      0: rss,
      1: heapTotal,
      2: heapUsed,
      3: external,
    } = usageBuffer;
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
  x: ObjectFreeze({ __proto__: null, symbols: fs.xSymbols }),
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

const denoNsUnstableById = { __proto__: null };

denoNsUnstableById[unstableIds.net] = {
  listenDatagram: net.createListenDatagram(
    op_net_listen_udp,
    op_net_listen_unixpacket,
  ),
};

core.defineGlobalProperties(denoNsUnstableById[unstableIds.net], {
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
