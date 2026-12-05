// Copyright 2018-2026 the Deno authors. MIT license.

import { primordials } from "ext:core/mod.js";
import {
  op_query_permission,
  op_request_permission,
  op_revoke_permission,
} from "ext:core/ops";
const {
  ArrayIsArray,
  ArrayPrototypeIncludes,
  ArrayPrototypeMap,
  ArrayPrototypeSlice,
  MapPrototypeGet,
  MapPrototypeHas,
  MapPrototypeSet,
  FunctionPrototypeCall,
  PromiseResolve,
  PromiseReject,
  ReflectHas,
  SafeArrayIterator,
  SafeMap,
  Symbol,
  SymbolFor,
  TypeError,
} = primordials;

import { pathFromURL } from "ext:deno_web/00_infra.js";
import type { URL } from "ext:deno_web/00_url.js";
import { Event, EventTarget } from "ext:deno_web/02_event.js";

const illegalConstructorKey = Symbol("illegalConstructorKey");

// A destructured primordial is a plain `symbol`; this key is a unique symbol.
declare const customInspectSym: unique symbol;
const customInspect: typeof customInspectSym = SymbolFor(
  "Deno.privateCustomInspect",
) as unknown as typeof customInspectSym;

type PermissionState = "granted" | "denied" | "prompt";

interface RawStatus {
  state: PermissionState;
  partial: boolean;
  status?: PermissionStatus;
}

interface StatusCacheValue {
  state: PermissionState;
  status: PermissionStatus;
  partial: boolean;
}

/** A permission descriptor; the `path`/`command` may still be URLs. */
interface PermissionDescriptor {
  name: string;
  path?: Parameters<typeof pathFromURL>[0];
  host?: string;
  command?: Parameters<typeof pathFromURL>[0];
  variable?: string;
  kind?: string;
}

const permissionNames: readonly string[] = [
  "read",
  "write",
  "net",
  "env",
  "sys",
  "run",
  "ffi",
  "import",
];

function opQuery(desc: PermissionDescriptor): RawStatus {
  return op_query_permission(desc) as RawStatus;
}

function opRevoke(desc: PermissionDescriptor): RawStatus {
  return op_revoke_permission(desc) as RawStatus;
}

function opRequest(desc: PermissionDescriptor): RawStatus {
  return op_request_permission(desc) as RawStatus;
}

class PermissionStatus extends EventTarget {
  #status: RawStatus;

  onchange: ((this: PermissionStatus, event: Event) => unknown) | null = null;

  get state(): PermissionState {
    return this.#status.state;
  }

  get partial(): boolean {
    return this.#status.partial;
  }

  constructor(status: RawStatus | null = null, key: unknown = null) {
    if (key != illegalConstructorKey) {
      throw new TypeError("Illegal constructor");
    }
    super();
    this.#status = status as RawStatus;
  }

  override dispatchEvent(event: Event): boolean {
    let dispatched = super.dispatchEvent(event);
    if (dispatched && this.onchange) {
      FunctionPrototypeCall(this.onchange, this, event);
      dispatched = !event.defaultPrevented;
    }
    return dispatched;
  }

  [customInspect](
    inspect: (value: unknown, options: unknown) => string,
    inspectOptions: unknown,
  ) {
    const object: Record<string, unknown> = {
      state: this.state,
      onchange: this.onchange,
    };
    if (this.partial) object.partial = this.partial;
    return `${this.constructor.name} ${inspect(object, inspectOptions)}`;
  }
}

const statusCache: Map<string, StatusCacheValue> = new SafeMap();

function cache(
  desc: PermissionDescriptor,
  rawStatus: RawStatus,
): PermissionStatus {
  let { name: key } = desc;
  if (
    (desc.name === "read" || desc.name === "write" || desc.name === "ffi") &&
    ReflectHas(desc, "path")
  ) {
    key += `-${desc.path}&`;
  } else if (
    (desc.name === "net" || desc.name === "import") &&
    ReflectHas(desc, "host")
  ) {
    key += `-${desc.host}&`;
  } else if (desc.name === "run" && desc.command) {
    key += `-${desc.command}&`;
  } else if (desc.name === "env" && desc.variable) {
    key += `-${desc.variable}&`;
  } else if (desc.name === "sys" && desc.kind) {
    key += `-${desc.kind}&`;
  } else {
    key += "$";
  }
  if (MapPrototypeHas(statusCache, key)) {
    const cachedObj = MapPrototypeGet(statusCache, key)!;
    if (
      cachedObj.state !== rawStatus.state ||
      cachedObj.partial !== rawStatus.partial
    ) {
      cachedObj.state = rawStatus.state;
      cachedObj.partial = rawStatus.partial;
      cachedObj.status.dispatchEvent(
        new Event("change", { cancelable: false }),
      );
    }
    return cachedObj.status;
  }
  const obj = rawStatus;
  const status = new PermissionStatus(obj, illegalConstructorKey);
  obj.status = status;
  MapPrototypeSet(statusCache, key, obj as StatusCacheValue);
  return status;
}

function isValidDescriptor(desc: unknown): desc is PermissionDescriptor {
  return (
    typeof desc === "object" &&
    desc !== null &&
    ArrayPrototypeIncludes(permissionNames, (desc as { name: string }).name)
  );
}

function formDescriptor(desc: PermissionDescriptor): void {
  if (desc.name === "read" || desc.name === "write" || desc.name === "ffi") {
    desc.path = pathFromURL(desc.path!);
  } else if (desc.name === "run") {
    desc.command = pathFromURL(desc.command!);
  }
}

class Permissions {
  constructor(key: unknown = null) {
    if (key != illegalConstructorKey) {
      throw new TypeError("Illegal constructor");
    }
  }

  query(desc: unknown) {
    try {
      return PromiseResolve(this.querySync(desc));
    } catch (error) {
      return PromiseReject(error);
    }
  }

  querySync(desc: unknown) {
    if (!isValidDescriptor(desc)) {
      throw new TypeError(
        `The provided value "${(desc as { name?: unknown } | null | undefined)?.name}" is not a valid permission name`,
      );
    }

    formDescriptor(desc);

    const status = opQuery(desc);
    return cache(desc, status);
  }

  revoke(desc: unknown) {
    try {
      return PromiseResolve(this.revokeSync(desc));
    } catch (error) {
      return PromiseReject(error);
    }
  }

  revokeSync(desc: unknown) {
    if (!isValidDescriptor(desc)) {
      throw new TypeError(
        `The provided value "${(desc as { name?: unknown } | null | undefined)?.name}" is not a valid permission name`,
      );
    }

    formDescriptor(desc);

    const status = opRevoke(desc);
    return cache(desc, status);
  }

  request(desc: unknown) {
    try {
      return PromiseResolve(this.requestSync(desc));
    } catch (error) {
      return PromiseReject(error);
    }
  }

  requestSync(desc: unknown) {
    if (!isValidDescriptor(desc)) {
      throw new TypeError(
        `The provided value "${(desc as { name?: unknown } | null | undefined)?.name}" is not a valid permission name.`,
      );
    }

    formDescriptor(desc);

    const status = opRequest(desc);
    return cache(desc, status);
  }
}

const permissions = new Permissions(illegalConstructorKey);

/** Converts all file URLs in FS allowlists to paths. */
function serializePermissions(rawPermissions: unknown) {
  if (typeof rawPermissions == "object" && rawPermissions != null) {
    const permissions = rawPermissions as Record<string, unknown>;
    const serializedPermissions: Record<string, unknown> = { __proto__: null };
    for (const key of new SafeArrayIterator([
      "read",
      "write",
      "run",
      "ffi",
      "import",
    ])) {
      if (ArrayIsArray(permissions[key])) {
        serializedPermissions[key] = ArrayPrototypeMap(
          permissions[key] as unknown[],
          (path: string | URL) => pathFromURL(path),
        );
      } else {
        serializedPermissions[key] = permissions[key];
      }
    }
    for (const key of new SafeArrayIterator(["env", "net", "sys"])) {
      if (ArrayIsArray(permissions[key])) {
        serializedPermissions[key] = ArrayPrototypeSlice(
          permissions[key] as unknown[],
        );
      } else {
        serializedPermissions[key] = permissions[key];
      }
    }
    return serializedPermissions;
  }
  return rawPermissions;
}

export { Permissions, permissions, PermissionStatus, serializePermissions };
