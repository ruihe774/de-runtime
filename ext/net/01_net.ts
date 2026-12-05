// Copyright 2018-2026 the Deno authors. MIT license.

import { core, primordials } from "ext:core/mod.js";
import {
  op_dns_resolve,
  op_net_accept_tcp,
  op_net_accept_unix,
  op_net_accept_vsock,
  op_net_connect_tcp,
  op_net_connect_unix,
  op_net_connect_vsock,
  op_net_join_multi_v4_udp,
  op_net_join_multi_v6_udp,
  op_net_leave_multi_v4_udp,
  op_net_leave_multi_v6_udp,
  op_net_listen_tcp,
  op_net_listen_unix,
  op_net_listen_vsock,
  op_net_recv_udp,
  op_net_recv_unixpacket,
  op_net_send_udp,
  op_net_send_unixpacket,
  op_net_set_broadcast_udp,
  op_net_set_multi_loopback_udp,
  op_net_set_multi_ttl_udp,
  op_set_keepalive,
  op_set_nodelay,
} from "ext:core/ops";
const {
  BadResourcePrototype,
  InterruptedPrototype,
  internalRidSymbol,
  internalFdSymbol,
  createCancelHandle,
} = core;
const UDP_DGRAM_MAXSIZE = 65507;

const {
  ArrayPrototypeMap,
  Error,
  Number,
  NumberIsNaN,
  NumberIsInteger,
  ObjectPrototypeIsPrototypeOf,
  ObjectDefineProperty,
  PromiseResolve,
  RangeError,
  SafeSet,
  String,
  SetPrototypeAdd,
  SetPrototypeDelete,
  SetPrototypeForEach,
  SymbolAsyncIterator,
  SymbolDispose,
  Symbol,
  TypeError,
  TypedArrayPrototypeSubarray,
  Uint8Array,
} = primordials;

import {
  bufferSourceAsUint8Array,
  bufferSourceByteLength,
} from "ext:deno_web/00_infra.js";
import type { BufferSource } from "ext:deno_web/00_infra.js";
import * as streams from "ext:deno_web/06_streams.js";
import * as abortSignal from "ext:deno_web/03_abort_signal.js";
import type { AbortSignal } from "ext:deno_web/03_abort_signal.js";
import type {
  ReadableStream as ReadableStreamClass,
  WritableStream as WritableStreamClass,
} from "ext:deno_web/06_streams.js";

/** A network address; which fields are set depends on the transport. */
interface Addr {
  transport: string;
  hostname?: string;
  port?: number;
  path?: string | null;
  cid?: number;
}

/** `IpAddr` of ext/net/ops.rs: what the ops return for a TCP/TLS socket address. */
interface IpAddr {
  hostname: string;
  port: number;
}

/** One answer of `op_dns_resolve` (`DnsRecordWithTtl` in ext/net/ops.rs); `data` is untagged, its shape depends on the record type. */
interface DnsRecordWithTtl {
  data:
    | string
    | string[]
    | { critical: boolean; tag: string; value: string }
    | { preference: number; exchange: string }
    | {
        order: number;
        preference: number;
        flags: string;
        services: string;
        regexp: string;
        replacement: string;
      }
    | {
        mname: string;
        rname: string;
        serial: number;
        refresh: number;
        retry: number;
        expire: number;
        minimum: number;
      }
    | { priority: number; weight: number; port: number; target: string };
  /** Only set for ANY queries. */
  recordType: string | null;
  ttl: number;
}

/** Marks an address the ops returned as plain data with its transport. */
function withTransport(addr: IpAddr, transport: string): Addr {
  const typed = addr as Addr;
  typed.transport = transport;
  return typed;
}

/** The options of `Deno.listen`, `listenDatagram` and `connect`, unvalidated. */
interface NetArgs {
  transport?: string | undefined;
  hostname?: string | undefined;
  port?: number | string | undefined;
  path?: string | undefined;
  cid?: number | undefined;
  reusePort?: boolean | undefined;
  reuseAddress?: boolean | undefined;
  loadBalanced?: boolean | undefined;
  tcpBacklog?: number | undefined;
  loopback?: boolean | undefined;
  signal?: AbortSignal | undefined;
  autoSelectFamily?: boolean | undefined;
  autoSelectFamilyAttemptDelay?: number | undefined;
  [listenOptionApiName]?: string | undefined;
}

async function write(rid: number, data: Uint8Array) {
  return await core.write(rid, data);
}

async function resolveDns(
  query: string,
  recordType: string,
  options?: { signal?: AbortSignal },
) {
  const signal = options?.signal;
  if (signal) {
    signal.throwIfAborted();
  }
  let cancelRid: number | undefined;
  let abortHandler: (() => void) | undefined;

  try {
    if (signal) {
      const rid = createCancelHandle();
      cancelRid = rid;
      abortHandler = () => core.tryClose(rid);
      signal[abortSignal.add](abortHandler);
    }

    const res = await op_dns_resolve(
      {
        cancelRid,
        query,
        recordType,
        options,
      },
      /* useEdns0 */ true,
    );
    return ArrayPrototypeMap(
      res as DnsRecordWithTtl[],
      (recordWithTtl) => recordWithTtl.data,
    );
  } finally {
    if (cancelRid !== undefined) {
      // The op consumes this on its normal path. Close it here as well in case
      // the op returned before taking ownership.
      core.tryClose(cancelRid);
    }
    if (abortHandler !== undefined) {
      signal![abortSignal.remove](abortHandler);
    }

    if (signal) {
      // always throw the abort error when aborted
      signal.throwIfAborted();
    }
  }
}

class Conn {
  #rid = 0;
  #remoteAddr: Addr;
  #localAddr: Addr;
  #unref = false;
  #pendingReadPromises = new SafeSet();

  #readable: ReadableStreamClass<Uint8Array> | undefined;
  #writable: WritableStreamClass<Uint8Array> | undefined;
  constructor(
    rid: number,
    remoteAddr: Addr,
    localAddr: Addr,
    fd?: number | null,
  ) {
    ObjectDefineProperty(this, internalRidSymbol, {
      __proto__: null,
      enumerable: false,
      value: rid,
    });
    ObjectDefineProperty(this, internalFdSymbol, {
      __proto__: null,
      enumerable: false,
      value: fd,
    });
    this.#rid = rid;
    this.#remoteAddr = remoteAddr;
    this.#localAddr = localAddr;
  }

  get remoteAddr() {
    return this.#remoteAddr;
  }

  get localAddr() {
    return this.#localAddr;
  }

  write(p: Uint8Array) {
    return write(this.#rid, p);
  }

  async read(buffer: BufferSource) {
    if (bufferSourceByteLength(buffer) === 0) {
      return 0;
    }
    const promise = core.read(this.#rid, bufferSourceAsUint8Array(buffer));
    if (this.#unref) core.unrefOpPromise(promise);
    SetPrototypeAdd(this.#pendingReadPromises, promise);
    let nread: number;
    try {
      nread = await promise;
    } catch (e) {
      throw e;
    } finally {
      SetPrototypeDelete(this.#pendingReadPromises, promise);
    }
    return nread === 0 ? null : nread;
  }

  close() {
    core.close(this.#rid);
  }

  closeWrite() {
    return core.shutdown(this.#rid);
  }

  get readable() {
    if (this.#readable === undefined) {
      this.#readable = streams.readableStreamForRidUnrefable(this.#rid);
      if (this.#unref) {
        streams.readableStreamForRidUnrefableUnref(this.#readable);
      }
    }
    return this.#readable;
  }

  get writable() {
    if (this.#writable === undefined) {
      this.#writable = streams.writableStreamForRid(this.#rid);
    }
    return this.#writable;
  }

  ref() {
    this.#unref = false;
    if (this.#readable) {
      streams.readableStreamForRidUnrefableRef(this.#readable);
    }

    SetPrototypeForEach(this.#pendingReadPromises, (promise) =>
      core.refOpPromise(promise),
    );
  }

  unref() {
    this.#unref = true;
    if (this.#readable) {
      streams.readableStreamForRidUnrefableUnref(this.#readable);
    }
    SetPrototypeForEach(this.#pendingReadPromises, (promise) =>
      core.unrefOpPromise(promise),
    );
  }

  [SymbolDispose]() {
    core.tryClose(this.#rid);
  }
}

class TcpConn extends Conn {
  #rid = 0;

  constructor(
    rid: number,
    remoteAddr: Addr,
    localAddr: Addr,
    fd?: number | null,
  ) {
    super(rid, remoteAddr, localAddr, fd);
    ObjectDefineProperty(this, internalRidSymbol, {
      __proto__: null,
      enumerable: false,
      value: rid,
    });
    this.#rid = rid;
  }

  setNoDelay(noDelay = true) {
    return op_set_nodelay(this.#rid, noDelay);
  }

  setKeepAlive(keepAlive = true) {
    return op_set_keepalive(this.#rid, keepAlive);
  }
}

class UnixConn extends Conn {
  constructor(rid: number, remoteAddr: Addr, localAddr: Addr) {
    super(rid, remoteAddr, localAddr);
    ObjectDefineProperty(this, internalRidSymbol, {
      __proto__: null,
      enumerable: false,
      value: rid,
    });
  }
}

class VsockConn extends Conn {
  constructor(rid: number, remoteAddr: Addr, localAddr: Addr) {
    super(rid, remoteAddr, localAddr);
    ObjectDefineProperty(this, internalRidSymbol, {
      __proto__: null,
      enumerable: false,
      value: rid,
    });
  }
}

class Listener {
  #rid = 0;
  #addr: Addr;
  #unref = false;
  #promise: Promise<unknown> | null = null;
  #type: string | null | undefined = null;

  constructor(rid: number, addr: Addr, type?: string) {
    ObjectDefineProperty(this, internalRidSymbol, {
      __proto__: null,
      enumerable: false,
      value: rid,
    });
    this.#rid = rid;
    this.#addr = addr;
    this.#type = type;
  }

  get addr() {
    return this.#addr;
  }

  #track<T>(promise: Promise<T>): Promise<T> {
    this.#promise = promise;
    if (this.#unref) core.unrefOpPromise(promise);
    return promise;
  }

  async accept() {
    switch (this.#type) {
      case "tcp": {
        const {
          0: rid,
          1: localAddr,
          2: remoteAddr,
          3: fd,
        } = (await this.#track(op_net_accept_tcp(this.#rid))) as [
          number,
          IpAddr,
          IpAddr,
          number | null,
        ];
        this.#promise = null;
        return new TcpConn(
          rid,
          withTransport(remoteAddr, "tcp"),
          withTransport(localAddr, "tcp"),
          fd,
        );
      }
      case "unix": {
        const {
          0: rid,
          1: localAddr,
          2: remoteAddr,
        } = await this.#track(op_net_accept_unix(this.#rid));
        this.#promise = null;
        return new UnixConn(
          rid,
          { transport: "unix", path: remoteAddr },
          { transport: "unix", path: localAddr },
        );
      }
      case "vsock": {
        const {
          0: rid,
          1: localAddr,
          2: remoteAddr,
        } = await this.#track(op_net_accept_vsock(this.#rid));
        this.#promise = null;
        return new VsockConn(
          rid,
          { transport: "vsock", cid: remoteAddr[0], port: remoteAddr[1] },
          { transport: "vsock", cid: localAddr[0], port: localAddr[1] },
        );
      }
      default:
        throw new Error(`Unsupported transport: ${this.addr.transport}`);
    }
  }

  async next() {
    let conn;
    try {
      conn = await this.accept();
    } catch (error) {
      if (
        ObjectPrototypeIsPrototypeOf(BadResourcePrototype, error as object) ||
        ObjectPrototypeIsPrototypeOf(InterruptedPrototype, error as object)
      ) {
        return { value: undefined, done: true };
      }
      throw error;
    }
    return { value: conn, done: false };
  }

  return(value: unknown) {
    this.close();
    return PromiseResolve({ value, done: true });
  }

  close() {
    core.close(this.#rid);
  }

  [SymbolDispose]() {
    core.tryClose(this.#rid);
  }

  [SymbolAsyncIterator]() {
    return this;
  }

  ref() {
    this.#unref = false;
    if (this.#promise !== null) {
      core.refOpPromise(this.#promise);
    }
  }

  unref() {
    this.#unref = true;
    if (this.#promise !== null) {
      core.unrefOpPromise(this.#promise);
    }
  }
}

declare const _dropMembershipSym: unique symbol;
const _dropMembership: typeof _dropMembershipSym = Symbol(
  "dropMembership",
) as unknown as typeof _dropMembershipSym;
declare const _setBroadcastSym: unique symbol;
const _setBroadcast: typeof _setBroadcastSym = Symbol(
  "setBroadcast",
) as unknown as typeof _setBroadcastSym;
declare const _setMultiLoopbackSym: unique symbol;
const _setMultiLoopback: typeof _setMultiLoopbackSym = Symbol(
  "setMultiLoopback",
) as unknown as typeof _setMultiLoopbackSym;
declare const _setMulticastTTLSym: unique symbol;
const _setMulticastTTL: typeof _setMulticastTTLSym = Symbol(
  "setMulticastTTL",
) as unknown as typeof _setMulticastTTLSym;

function setDatagramBroadcast(conn: DatagramConn, broadcast: boolean) {
  return conn[_setBroadcast](broadcast);
}

function setMulticastLoopback(
  conn: DatagramConn,
  v6: boolean,
  loopback: boolean,
) {
  return conn[_setMultiLoopback](v6, loopback);
}

function dropMembership(
  conn: DatagramConn,
  v6: boolean,
  addr: string,
  multiInterface: string | number,
) {
  return conn[_dropMembership](v6, addr, multiInterface);
}

function setMulticastTTL(conn: DatagramConn, ttl: number) {
  return conn[_setMulticastTTL](ttl);
}

class DatagramConn {
  declare bufSize: number;
  #rid = 0;
  #addr: Addr;
  #unref = false;
  #promise: Promise<unknown> | null = null;

  constructor(rid: number, addr: Addr, bufSize = UDP_DGRAM_MAXSIZE) {
    this.#rid = rid;
    this.#addr = addr;
    this.bufSize = bufSize;
  }

  get addr() {
    return this.#addr;
  }

  [_setBroadcast](broadcast: boolean) {
    op_net_set_broadcast_udp(this.#rid, broadcast);
  }

  [_dropMembership](
    v6: boolean,
    addr: string,
    multiInterface: string | number,
  ) {
    if (v6) {
      return op_net_leave_multi_v6_udp(this.#rid, addr, Number(multiInterface));
    }

    return op_net_leave_multi_v4_udp(this.#rid, addr, String(multiInterface));
  }

  [_setMulticastTTL](ttl: number) {
    return op_net_set_multi_ttl_udp(this.#rid, ttl);
  }

  [_setMultiLoopback](v6: boolean, loopback: boolean) {
    return op_net_set_multi_loopback_udp(this.#rid, !v6, loopback);
  }

  async joinMulticastV4(addr: string, multiInterface: string) {
    await op_net_join_multi_v4_udp(this.#rid, addr, multiInterface);

    return {
      leave: () => op_net_leave_multi_v4_udp(this.#rid, addr, multiInterface),
      setLoopback: (loopback: boolean) =>
        op_net_set_multi_loopback_udp(this.#rid, true, loopback),
      setTTL: (ttl: number) => op_net_set_multi_ttl_udp(this.#rid, ttl),
    };
  }

  async joinMulticastV6(addr: string, multiInterface: number) {
    await op_net_join_multi_v6_udp(this.#rid, addr, multiInterface);

    return {
      leave: () => op_net_leave_multi_v6_udp(this.#rid, addr, multiInterface),
      setLoopback: (loopback: boolean) =>
        op_net_set_multi_loopback_udp(this.#rid, false, loopback),
    };
  }

  async receive(p?: Uint8Array) {
    const buf = p || new Uint8Array(this.bufSize);
    let nread: number;
    let remoteAddr: Addr;
    switch (this.addr.transport) {
      case "udp": {
        const promise = op_net_recv_udp(this.#rid, buf);
        this.#promise = promise;
        if (this.#unref) core.unrefOpPromise(promise);
        const received = await promise;
        nread = Number(received[0]);
        remoteAddr = withTransport(received[1] as IpAddr, "udp");
        break;
      }
      case "unixpacket": {
        const received = await op_net_recv_unixpacket(this.#rid, buf);
        nread = Number(received[0]);
        remoteAddr = { transport: "unixpacket", path: received[1] };
        break;
      }
      default:
        throw new Error(`Unsupported transport: ${this.addr.transport}`);
    }
    const sub = TypedArrayPrototypeSubarray(buf, 0, nread);
    return [sub, remoteAddr];
  }

  async send(
    p: Uint8Array,
    opts: { hostname?: string; port: number; path?: string },
  ) {
    switch (this.addr.transport) {
      case "udp":
        return await op_net_send_udp(
          this.#rid,
          { hostname: opts.hostname ?? "127.0.0.1", port: opts.port },
          p,
        );
      case "unixpacket":
        return await op_net_send_unixpacket(this.#rid, opts.path!, p);
      default:
        throw new Error(`Unsupported transport: ${this.addr.transport}`);
    }
  }

  close() {
    core.close(this.#rid);
  }

  ref() {
    this.#unref = false;
    if (this.#promise !== null) {
      core.refOpPromise(this.#promise);
    }
  }

  unref() {
    this.#unref = true;
    if (this.#promise !== null) {
      core.unrefOpPromise(this.#promise);
    }
  }

  async *[SymbolAsyncIterator]() {
    while (true) {
      try {
        yield await this.receive();
      } catch (err) {
        if (
          ObjectPrototypeIsPrototypeOf(BadResourcePrototype, err as object) ||
          ObjectPrototypeIsPrototypeOf(InterruptedPrototype, err as object)
        ) {
          break;
        }
        throw err;
      }
    }
  }
}

const listenOptionApiName = Symbol("listenOptionApiName");

function listen(args: NetArgs) {
  switch (args.transport ?? "tcp") {
    case "tcp": {
      const port = validatePort(args.port, true);
      const { 0: rid, 1: tcpAddr } = op_net_listen_tcp(
        {
          hostname: args.hostname ?? "0.0.0.0",
          port,
        },
        args.reusePort ?? false,
        args.loadBalanced ?? false,
        args.tcpBacklog ?? 511,
      ) as [number, IpAddr];
      return new Listener(rid, withTransport(tcpAddr, "tcp"), "tcp");
    }
    case "unix": {
      const { 0: rid, 1: path } = op_net_listen_unix(
        args.path!,
        args[listenOptionApiName] ?? "Deno.listen",
      );
      const addr = {
        transport: "unix",
        path,
      };
      return new Listener(rid, addr, "unix");
    }
    case "vsock": {
      const {
        0: rid,
        1: cid,
        2: port,
      } = op_net_listen_vsock(args.cid!, args.port as number);
      const addr = {
        transport: "vsock",
        cid,
        port,
      };
      return new Listener(rid, addr, "vsock");
    }
    default:
      throw new TypeError(`Unsupported transport: '${args.transport}'`);
  }
}

function validatePort(maybePort: unknown, isServer = false) {
  // A missing port means "any available port" (port 0) for servers. Clients
  // must always specify a port to connect to, so a missing port is left as-is
  // and rejected below.
  if (isServer && (maybePort === null || maybePort === undefined)) {
    maybePort = 0;
  }
  if (typeof maybePort !== "number" && typeof maybePort !== "string") {
    throw new TypeError(`Invalid port (expected number): ${maybePort}`);
  }
  if (maybePort === "") throw new TypeError("Invalid port: ''");
  const port = Number(maybePort);
  if (!NumberIsInteger(port)) {
    if (NumberIsNaN(port) && !NumberIsNaN(maybePort)) {
      throw new TypeError(`Invalid port: '${maybePort}'`);
    } else {
      throw new TypeError(`Invalid port: ${maybePort}`);
    }
  } else if (port < (isServer ? 0 : 1) || port > 65535) {
    // Servers may bind to port 0 (OS-assigned), clients may not connect to it.
    throw new RangeError(`Invalid port (out of range): ${maybePort}`);
  }
  return port;
}

function createListenDatagram(
  udpOpFn: (
    addr: unknown,
    reuseAddress: boolean,
    loopback: boolean,
  ) => [number, unknown],
  unixOpFn: (path?: string | null) => [number, string | null],
) {
  return function listenDatagram(args: NetArgs) {
    switch (args.transport) {
      case "udp": {
        const port = validatePort(args.port, true);
        const { 0: rid, 1: udpAddr } = udpOpFn(
          {
            hostname: args.hostname ?? "0.0.0.0",
            port,
          },
          args.reuseAddress ?? false,
          args.loopback ?? false,
        );
        return new DatagramConn(rid, withTransport(udpAddr as IpAddr, "udp"));
      }
      case "unixpacket": {
        const { 0: rid, 1: path } = unixOpFn(args.path);
        const addr = {
          transport: "unixpacket",
          path,
        };
        return new DatagramConn(rid, addr);
      }
      default:
        throw new TypeError(`Unsupported transport: '${args.transport}'`);
    }
  };
}

async function connect(args: NetArgs) {
  switch (args.transport ?? "tcp") {
    case "tcp": {
      const signal = args?.signal;
      if (signal) {
        signal.throwIfAborted();
      }
      const port = validatePort(args.port);
      let cancelRid: number | undefined;
      let abortHandler: (() => void) | undefined;

      try {
        if (signal) {
          const rid = createCancelHandle();
          cancelRid = rid;
          abortHandler = () => core.tryClose(rid);
          signal[abortSignal.add](abortHandler);
        }

        const {
          0: rid,
          1: localAddr,
          2: remoteAddr,
        } = (await op_net_connect_tcp(
          {
            hostname: args.hostname ?? "127.0.0.1",
            port,
          },
          undefined,
          cancelRid,
          {
            autoSelectFamily: args.autoSelectFamily ?? true,
            autoSelectFamilyAttemptDelay:
              args.autoSelectFamilyAttemptDelay ?? 250,
          },
        )) as [number, IpAddr, IpAddr];
        return new TcpConn(
          rid,
          withTransport(remoteAddr, "tcp"),
          withTransport(localAddr, "tcp"),
        );
      } finally {
        if (cancelRid !== undefined) {
          // The op consumes this on its normal path. Close it here as well in
          // case the op returned before taking ownership.
          core.tryClose(cancelRid);
        }
        if (abortHandler !== undefined) {
          signal![abortSignal.remove](abortHandler);
        }
        if (signal) {
          signal.throwIfAborted();
        }
      }
    }
    case "unix": {
      const {
        0: rid,
        1: localAddr,
        2: remoteAddr,
      } = await op_net_connect_unix(args.path!);
      return new UnixConn(
        rid,
        { transport: "unix", path: remoteAddr },
        { transport: "unix", path: localAddr },
      );
    }
    case "vsock": {
      const {
        0: rid,
        1: localAddr,
        2: remoteAddr,
      } = await op_net_connect_vsock(args.cid!, args.port as number);
      return new VsockConn(
        rid,
        { transport: "vsock", cid: remoteAddr[0], port: remoteAddr[1] },
        { transport: "vsock", cid: localAddr[0], port: localAddr[1] },
      );
    }
    default:
      throw new TypeError(`Unsupported transport: '${args.transport}'`);
  }
}

export type { Addr, IpAddr, NetArgs };
export { withTransport };
export {
  Conn,
  connect,
  createListenDatagram,
  dropMembership,
  listen,
  Listener,
  listenOptionApiName,
  resolveDns,
  setDatagramBroadcast,
  setMulticastLoopback,
  setMulticastTTL,
  TcpConn,
  UnixConn,
  validatePort,
  VsockConn,
};
