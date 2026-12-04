// Copyright 2018-2026 the Deno authors. MIT license.

// JS glue for the native `CSSStyleSheet` / `CSSRule` implementation in
// css_stylesheet.rs (CSS module scripts, `with { type: "css" }`). The classes
// themselves are implemented in Rust as cppgc objects; this file only wires
// up custom inspect output and WebIDL interface conventions.

import { primordials } from "ext:core/mod.js";
import { CSSRule, CSSStyleSheet } from "ext:core/ops";
const {
  ObjectDefineProperty,
  ObjectPrototypeIsPrototypeOf,
  SymbolFor,
} = primordials;

import * as webidl from "ext:deno_webidl/00_webidl.js";
import { createFilteredInspectProxy } from "ext:deno_web/00_inspect_proxy.js";

const CSSRulePrototype = CSSRule.prototype;
const CSSStyleSheetPrototype = CSSStyleSheet.prototype;

function defineCustomInspect(prototype: object, keys: string[]) {
  ObjectDefineProperty(
    prototype,
    SymbolFor("Deno.privateCustomInspect"),
    {
      __proto__: null,
      value: function customInspect(
        this: object,
        inspect: (value: unknown, options: unknown) => unknown,
        inspectOptions: unknown,
      ) {
        return inspect(
          createFilteredInspectProxy({
            object: this,
            evaluate: ObjectPrototypeIsPrototypeOf(prototype, this),
            keys,
          }),
          inspectOptions,
        );
      },
      enumerable: false,
      writable: true,
      configurable: true,
    },
  );
}

defineCustomInspect(CSSRulePrototype, ["cssText"]);
defineCustomInspect(CSSStyleSheetPrototype, ["cssRules"]);

webidl.configureInterface(CSSRule);
webidl.configureInterface(CSSStyleSheet);

export { CSSRule, CSSRulePrototype, CSSStyleSheet, CSSStyleSheetPrototype };
