// Copyright 2018-2026 the Deno authors. MIT license.

import { core, internals, primordials } from "ext:core/mod.js";
import {
  op_net_accept_tls,
  op_net_connect_tls,
  op_net_listen_tls,
  op_tls_cert_resolver_create,
  op_tls_cert_resolver_poll,
  op_tls_cert_resolver_resolve,
  op_tls_cert_resolver_resolve_error,
  op_tls_handshake,
  op_tls_key_null,
  op_tls_key_static,
  op_tls_start,
} from "ext:core/ops";
const { internalRidSymbol } = core;
const {
  ObjectDefineProperty,
  ObjectFreeze,
  ObjectSetPrototypeOf,
  TypeError,
  SymbolFor,
} = primordials;

const EMPTY_OPTIONS = ObjectFreeze(ObjectSetPrototypeOf({}, null));

import {
  Conn,
  Listener,
  validatePort,
  withTransport,
} from "ext:deno_net/01_net.js";
import type { Addr, IpAddr } from "ext:deno_net/01_net.js";
import type { TlsKeyLookup, TlsKeysHolder } from "ext:core/ops";

/** The key material options of `connectTls`, `listenTls` and a certificate resolver's result. */
type TlsKeyOptions = {
  keyFormat?: string | undefined;
  cert?: string | undefined;
  key?: string | undefined;
};

type TlsClientOptions = {
  caCerts?: string[] | undefined;
  alpnProtocols?: string[] | undefined;
  unsafelyDisableHostnameVerification?: boolean | undefined;
};

interface TlsHandshakeInfo {
  /** The ALPN protocol selected during negotiation, or `null` if none. */
  alpnProtocol: string | null;
}

class TlsConn extends Conn {
  #rid = 0;

  constructor(rid: number, remoteAddr: Addr, localAddr: Addr) {
    super(rid, remoteAddr, localAddr);
    ObjectDefineProperty(this, internalRidSymbol, {
      __proto__: null,
      enumerable: false,
      value: rid,
    });
    this.#rid = rid;
  }

  handshake(): Promise<TlsHandshakeInfo> {
    return op_tls_handshake(this.#rid) as Promise<TlsHandshakeInfo>;
  }
}

async function connectTls({
  port,
  hostname = "127.0.0.1",
  transport = "tcp",
  caCerts = [],
  alpnProtocols = undefined,
  keyFormat = undefined,
  cert = undefined,
  key = undefined,
  unsafelyDisableHostnameVerification = false,
  autoSelectFamily = true,
  autoSelectFamilyAttemptDelay = 250,
}: TlsKeyOptions &
  TlsClientOptions & {
    port: number;
    hostname?: string;
    transport?: string;
    autoSelectFamily?: boolean;
    autoSelectFamilyAttemptDelay?: number;
  }) {
  if (transport !== "tcp") {
    throw new TypeError(`Unsupported transport: '${transport}'`);
  }

  const keyPair = loadTlsKeyPair("Deno.connectTls", {
    keyFormat,
    cert,
    key,
  });
  // TODO(mmastrac): We only expose this feature via symbol for now. This should actually be a feature
  // in Deno.connectTls, however.
  const serverName = arguments[0][serverNameSymbol] ?? null;
  const {
    0: rid,
    1: localAddr,
    2: remoteAddr,
  } = (await op_net_connect_tls(
    { hostname, port },
    { caCerts, alpnProtocols, serverName, unsafelyDisableHostnameVerification },
    keyPair,
    { autoSelectFamily, autoSelectFamilyAttemptDelay },
  )) as [number, IpAddr, IpAddr];
  return new TlsConn(
    rid,
    withTransport(remoteAddr, "tcp"),
    withTransport(localAddr, "tcp"),
  );
}

class TlsListener extends Listener {
  #rid = 0;

  constructor(rid: number, addr: Addr) {
    super(rid, addr);
    ObjectDefineProperty(this, internalRidSymbol, {
      __proto__: null,
      enumerable: false,
      value: rid,
    });
    this.#rid = rid;
  }

  override async accept() {
    const {
      0: rid,
      1: localAddr,
      2: remoteAddr,
    } = (await op_net_accept_tls(this.#rid)) as [number, IpAddr, IpAddr];
    return new TlsConn(
      rid,
      withTransport(remoteAddr, "tcp"),
      withTransport(localAddr, "tcp"),
    );
  }
}

/**
 * Returns true if this object has the shape of one of the certified key material
 * interfaces.
 */
function hasTlsKeyPairOptions(options: TlsKeyOptions) {
  // TODO(mmastrac): remove this temporary symbol when the API lands
  if ((options as Record<symbol, unknown>)[resolverSymbol] !== undefined) {
    return true;
  }
  return options.cert !== undefined || options.key !== undefined;
}

/**
 * Loads a TLS keypair from one of the various options. If no key material is provided,
 * returns a special Null keypair.
 */
function loadTlsKeyPair(
  api: string,
  { keyFormat, cert, key }: TlsKeyOptions,
): TlsKeysHolder {
  // TODO(mmastrac): remove this temporary symbol when the API lands
  if (arguments[1][resolverSymbol] !== undefined) {
    return createTlsKeyResolver(arguments[1][resolverSymbol]);
  }

  // Check for "pem" format
  if (keyFormat !== undefined && keyFormat !== "pem") {
    throw new TypeError(
      `If "keyFormat" is specified, it must be "pem": received "${keyFormat}"`,
    );
  }

  if (cert !== undefined && key === undefined) {
    throw new TypeError(
      `If \`cert\` is specified, \`key\` must be specified as well for \`${api}\``,
    );
  }
  if (cert === undefined && key !== undefined) {
    throw new TypeError(
      `If \`key\` is specified, \`cert\` must be specified as well for \`${api}\``,
    );
  }

  if (cert !== undefined && key !== undefined) {
    return op_tls_key_static(cert, key);
  } else {
    return op_tls_key_null();
  }
}

function listenTls({
  port = 0,
  hostname = "0.0.0.0",
  transport = "tcp",
  alpnProtocols = undefined,
  reusePort = false,
  tcpBacklog = 511,
}: TlsKeyOptions & {
  port?: number | string | undefined;
  hostname?: string | undefined;
  transport?: string | undefined;
  alpnProtocols?: string[] | undefined;
  reusePort?: boolean | undefined;
  tcpBacklog?: number | undefined;
}) {
  if (transport !== "tcp") {
    throw new TypeError(`Unsupported transport: '${transport}'`);
  }
  port = validatePort(port, true);

  if (!hasTlsKeyPairOptions(arguments[0])) {
    throw new TypeError(
      "A key and certificate are required for `Deno.listenTls`",
    );
  }
  const keyPair = loadTlsKeyPair("Deno.listenTls", arguments[0]);
  const { 0: rid, 1: localAddr } = op_net_listen_tls(
    { hostname, port },
    { alpnProtocols, reusePort, tcpBacklog },
    keyPair,
  ) as [number, IpAddr];
  return new TlsListener(rid, withTransport(localAddr, transport));
}

// eslint-disable-next-line require-await -- async keeps startTls a promise-returning API: a synchronous throw becomes a rejection
async function startTls(
  conn: Record<symbol, number>,
  {
    hostname = "127.0.0.1",
    caCerts = [],
    alpnProtocols = undefined,
    unsafelyDisableHostnameVerification = false,
  }: TlsClientOptions & { hostname?: string } = EMPTY_OPTIONS,
) {
  return startTlsInternal(conn, {
    hostname,
    caCerts,
    alpnProtocols,
    unsafelyDisableHostnameVerification,
  });
}

function startTlsInternal(
  conn: Record<symbol, number>,
  {
    hostname = "127.0.0.1",
    caCerts = [],
    alpnProtocols = undefined,
    keyPair = null,
    rejectUnauthorized,
    unsafelyDisableHostnameVerification,
  }: TlsClientOptions & {
    hostname?: string;
    keyPair?: TlsKeysHolder | null;
    rejectUnauthorized?: boolean;
  },
) {
  const {
    0: rid,
    1: localAddr,
    2: remoteAddr,
  } = op_tls_start(
    {
      rid: conn[internalRidSymbol],
      hostname,
      caCerts,
      alpnProtocols,
      rejectUnauthorized,
      unsafelyDisableHostnameVerification,
    },
    keyPair,
  );
  return new TlsConn(rid, remoteAddr as Addr, localAddr as Addr);
}

const resolverSymbol = SymbolFor("unstableSniResolver");
const serverNameSymbol = SymbolFor("unstableServerName");

function createTlsKeyResolver(
  callback: (sni: string) => unknown,
): TlsKeysHolder {
  const { 0: resolver, 1: lookup } = op_tls_cert_resolver_create() as [
    TlsKeysHolder,
    TlsKeyLookup,
  ];
  void (async () => {
    while (true) {
      const sni = await op_tls_cert_resolver_poll(lookup);
      if (typeof sni !== "string") {
        break;
      }
      void (async () => {
        try {
          const key = (await callback(sni)) as TlsKeyOptions;
          if (!hasTlsKeyPairOptions(key)) {
            op_tls_cert_resolver_resolve_error(lookup, sni, "Invalid key");
          } else {
            const resolved = loadTlsKeyPair("Deno.listenTls", key);
            op_tls_cert_resolver_resolve(lookup, sni, resolved);
          }
        } catch (e) {
          op_tls_cert_resolver_resolve_error(lookup, sni, (e as Error).message);
        }
      })();
    }
  })();
  return resolver;
}

internals.resolverSymbol = resolverSymbol;
internals.serverNameSymbol = serverNameSymbol;
internals.createTlsKeyResolver = createTlsKeyResolver;

export type { TlsKeyOptions };
export {
  connectTls,
  hasTlsKeyPairOptions,
  listenTls,
  loadTlsKeyPair,
  startTls,
  startTlsInternal,
  TlsConn,
  TlsListener,
};
