// Copyright 2018-2026 the Deno authors. MIT license.

import { createFilteredInspectProxy } from "ext:deno_web/00_inspect_proxy.js";
import { markNotSerializable } from "ext:deno_web/00_not_serializable.js";
import { core, primordials } from "ext:core/mod.js";
import {
  op_bootstrap_language,
  op_bootstrap_numcpus,
  op_bootstrap_user_agent,
} from "ext:core/ops";
const {
  ObjectDefineProperties,
  ObjectGetOwnPropertyDescriptor,
  ObjectPrototypeIsPrototypeOf,
  SymbolFor,
  StringPrototypeToUpperCase,
  StringPrototypeSlice,
  ObjectDefineProperty,
  SymbolToStringTag,
  TypeError,
} = primordials;

const globalThis_ = globalThis;

import * as location from "ext:deno_web/12_location.js";
import * as webidl from "ext:deno_webidl/00_webidl.js";
import * as globalInterfaces from "ext:deno_web/04_global_interfaces.js";
import * as locksMod from "ext:deno_web/locks.js";
import {
  NavigatorUAData,
  navigatorUAData,
} from "ext:runtime/97_navigator_user_agent_data.js";
import * as promptMod from "ext:runtime/41_prompt.js";

/**
 * @param {string} arch
 * @param {string} platform
 * @returns {string}
 */
function getNavigatorPlatform(arch: string, platform: string) {
  switch (platform) {
    case "darwin":
      // On macOS, modern browsers return 'MacIntel' even if running on Apple Silicon.
      return "MacIntel";

    case "windows":
      // On Windows, modern browsers return 'Win32' even if running on a 64-bit version of Windows.
      // https://developer.mozilla.org/en-US/docs/Web/API/Navigator/platform#usage_notes
      return "Win32";

    case "linux":
      return `Linux ${arch}`;

    case "freebsd":
      if (arch === "x86_64") {
        return "FreeBSD amd64";
      }
      return `FreeBSD ${arch}`;

    case "solaris":
      return `SunOS ${arch}`;

    case "aix":
      return "AIX";

    default:
      return `${StringPrototypeToUpperCase(platform[0])}${StringPrototypeSlice(
        platform,
        1,
      )} ${arch}`;
  }
}

class Navigator {
  constructor() {
    webidl.illegalConstructor();
  }

  [SymbolFor("Deno.privateCustomInspect")](
    inspect: (value: unknown, options?: unknown) => string,
    inspectOptions: unknown,
  ) {
    return inspect(
      createFilteredInspectProxy({
        object: this,
        evaluate: ObjectPrototypeIsPrototypeOf(NavigatorPrototype, this),
        keys: [
          "hardwareConcurrency",
          "userAgent",
          "language",
          "languages",
          "platform",
          "userAgentData",
        ],
      }),
      inspectOptions,
    );
  }
}

const navigator = webidl.createBranded(Navigator);

function memoizeLazy<T>(f: () => T): () => T {
  let v_: T | null = null;
  return () => {
    if (v_ === null) {
      v_ = f();
    }
    return v_ as T;
  };
}

const numCpus = memoizeLazy(() => op_bootstrap_numcpus());
const userAgent = memoizeLazy(() => op_bootstrap_user_agent());
const language = memoizeLazy(() => op_bootstrap_language());
const platform = memoizeLazy(() =>
  getNavigatorPlatform(core.build.arch, core.build.os),
);

ObjectDefineProperties(Navigator.prototype, {
  hardwareConcurrency: {
    __proto__: null,
    configurable: true,
    enumerable: true,
    get() {
      webidl.assertBranded(this, NavigatorPrototype);
      return numCpus();
    },
  },
  userAgent: {
    __proto__: null,
    configurable: true,
    enumerable: true,
    get() {
      webidl.assertBranded(this, NavigatorPrototype);
      return userAgent();
    },
  },
  language: {
    __proto__: null,
    configurable: true,
    enumerable: true,
    get() {
      webidl.assertBranded(this, NavigatorPrototype);
      return language();
    },
  },
  languages: {
    __proto__: null,
    configurable: true,
    enumerable: true,
    get() {
      webidl.assertBranded(this, NavigatorPrototype);
      return [language()];
    },
  },
  locks: {
    __proto__: null,
    configurable: true,
    enumerable: true,
    get() {
      webidl.assertBranded(this, NavigatorPrototype);
      return locksMod.locks;
    },
  },
  platform: {
    __proto__: null,
    configurable: true,
    enumerable: true,
    get() {
      webidl.assertBranded(this, NavigatorPrototype);
      return platform();
    },
  },
  userAgentData: {
    __proto__: null,
    configurable: true,
    enumerable: true,
    get() {
      webidl.assertBranded(this, NavigatorPrototype);
      return navigatorUAData;
    },
  },
});
const NavigatorPrototype = Navigator.prototype;
markNotSerializable(NavigatorPrototype);
ObjectDefineProperty(NavigatorPrototype, SymbolToStringTag, {
  __proto__: null,
  value: "Navigator",
  writable: false,
  enumerable: false,
  configurable: true,
});

const selfGetter = ObjectGetOwnPropertyDescriptor(
  {
    get self() {
      if (this !== null && this !== undefined && this !== globalThis_) {
        throw new TypeError("Illegal invocation");
      }
      return globalThis_;
    },
  },
  "self",
)!.get;

const mainRuntimeGlobalProperties = {
  Location: location.locationConstructorDescriptor,
  location: location.locationDescriptor,
  Window: globalInterfaces.windowConstructorDescriptor,
  self: core.propGetterOnly(selfGetter),
  Navigator: core.propNonEnumerable(Navigator),
  navigator: core.propGetterOnly(() => navigator),
  NavigatorUAData: core.propNonEnumerable(NavigatorUAData),
  alert: core.propWritable(promptMod.alert),
  confirm: core.propWritable(promptMod.confirm),
  prompt: core.propWritable(promptMod.prompt),
};

export { mainRuntimeGlobalProperties, memoizeLazy };
