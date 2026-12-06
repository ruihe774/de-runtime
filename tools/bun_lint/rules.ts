// Copyright 2018-2026 the Deno authors. MIT license.

// Mapping from the `deno lint` rules this repo enables (the `recommended` tag plus
// `ban-untagged-todo`, `camelcase`, `no-console`, `guard-for-in`; minus
// `no-invalid-triple-slash-reference`) to `bun lint` rule names.

/** Deno rule -> Bun rule. Rules not listed keep their name (the ESLint core rules). */
const RENAMED: Record<string, string> = {
  "adjacent-overload-signatures":
    "@typescript-eslint/adjacent-overload-signatures",
  "ban-ts-comment": "@typescript-eslint/ban-ts-comment",
  "ban-types": "@typescript-eslint/ban-types",
  "ban-untagged-todo": "deno-internal/ban-untagged-todo",
  "no-empty-interface": "@typescript-eslint/no-empty-interface",
  "no-explicit-any": "@typescript-eslint/no-explicit-any",
  "no-extra-non-null-assertion":
    "@typescript-eslint/no-extra-non-null-assertion",
  "no-misused-new": "@typescript-eslint/no-misused-new",
  "no-namespace": "@typescript-eslint/no-namespace",
  "no-this-alias": "@typescript-eslint/no-this-alias",
  "prefer-as-const": "@typescript-eslint/prefer-as-const",
  "prefer-namespace-keyword": "@typescript-eslint/prefer-namespace-keyword",
};

export interface RulesOptions {
  bootstrap: boolean;
  typeAware?: boolean;
  pluginPath: string;
}

/** An oxlint rule setting: the level, or the level followed by the rule's options. */
export type RuleSetting = string | [level: string, ...options: unknown[]];

/** Deno rules with no Bun counterpart (see the spike notes); their ignore comments are dropped. */
export const UNMAPPED = new Set([
  "ban-unknown-rule-code", // ESLint: --report-unused-disable-directives covers part of it
  "ban-untagged-ignore",
  "ban-unused-ignore",
  "no-await-in-sync-fn", // a parse error in oxc
  "no-deprecated-deno-api",
  "no-empty-enum",
  "no-import-assertions",
  "no-sloppy-imports",
  "no-unversioned-import",
  "no-window",
  "no-window-prefix",
]);

export function denoToBunRule(rule: string): string | null {
  if (UNMAPPED.has(rule) || rule.startsWith("jsx-")) return null;
  return RENAMED[rule] ?? rule;
}

/**
 * The `bun lint` config equivalent to `tools/lint.ts`'s deno lint run, in oxlint's JSON format
 * (`bun lint --config`). `pluginPath` is the absolute path of ./deno_internal_plugin.ts.
 *
 * `bootstrap`: the runtime/ext sources, which also get
 * `prefer-primordials`. `typeAware`: also the rules that need types (TYPE_AWARE_RULES); the run must pass
 * `--type-aware --tsconfig=tsconfig.json` and only list files of that tsconfig. (`overrides` would do it in one run, but their globs are relative to the
 * config file and Bun applies them only with a `**` prefix, so there are two runs.)
 */
export function bunConfig({
  bootstrap,
  typeAware = false,
  pluginPath,
}: RulesOptions): {
  plugins: string[];
  categories: Record<string, RuleSetting>;
  jsPlugins: string[];
  rules: Record<string, RuleSetting>;
} {
  const rules: Record<string, RuleSetting> = {};
  // Deno's `recommended` tag plus ban-untagged-todo, camelcase, no-console, guard-for-in, minus
  // no-invalid-triple-slash-reference, as far as Bun has a counterpart (see UNMAPPED).
  for (const rule of ENABLED_DENO_RULES) {
    const bunRule = denoToBunRule(rule);
    if (bunRule !== null) rules[bunRule] = "error";
  }
  for (const rule of EXTRA_RULES) rules[rule] = "error";
  if (typeAware) {
    delete rules["require-await"]; // replaced by the type-aware one
    for (const rule of TYPE_AWARE_RULES) rules[rule] = "error";
    // DOMException gets Error.prototype by `ObjectSetPrototypeOf`, so its type does not extend Error.
    rules["@typescript-eslint/only-throw-error"] = [
      "error",
      {
        allow: [
          {
            from: "file",
            name: "DOMException",
            path: "ext/web/01_dom_exception.ts",
          },
          {
            from: "file",
            name: "WebTransportError",
            path: "ext/web/webtransport.ts",
          },
        ],
        allowThrowingUnknown: true, // rethrowing a caught value or an abort reason
      },
    ];
  }
  Object.assign(rules, {
    // Options chosen to match what deno lint reports on this repository (see the spike notes):
    // deno ignores `_` names, unused non-last arguments and `op_*`/`NumberMAX_SAFE_INTEGER`
    // style identifiers, and only flags a destructuring when no binding could be `const`.
    "no-unused-vars": [
      "error",
      {
        args: "all",
        argsIgnorePattern: "^_",
        varsIgnorePattern: "^_",
        caughtErrors: "all",
        caughtErrorsIgnorePattern: "^_",
      },
    ],
    "prefer-const": ["error", { destructuring: "all" }],
    // `cond && f()` as a statement is used all over the sources.
    "@typescript-eslint/no-unused-expressions": [
      "error",
      { allowShortCircuit: true },
    ],
    "@typescript-eslint/ban-ts-comment": [
      "error",
      // `@ts-ignore` is banned: `@ts-expect-error` fails when it is no longer needed.
      { "ts-ignore": true, "ts-expect-error": "allow-with-description" },
    ],
    camelcase: [
      "error",
      {
        properties: "never",
        ignoreImports: true,
        ignoreDestructuring: true,
        allow: ["^op_", "^[A-Za-z]+[A-Z0-9]*_[A-Z0-9_]+$"],
      },
    ],
  });
  Object.assign(rules, {
    // Replaces Deno's ban-untagged-ignore: a directive must name its rules.
    "unicorn/no-abusive-eslint-disable": "error",
    "bun/consistent-directive-prefix": "error",
    // Local rules (tools/bun_lint/deno_internal_plugin.ts).
    "deno-internal/require-disable-reason": "error",
  });
  if (bootstrap) {
    rules["deno-internal/prefer-primordials"] = "error";
    rules["deno-internal/no-file-wide-any"] = [
      "error",
      { allow: ALLOWED_FILE_WIDE_ANY },
    ];
  }
  return {
    // Bun turns on its own defaults (some of them warnings) unless told otherwise.
    plugins: ["typescript", "unicorn"],
    categories: { correctness: "off" },
    jsPlugins: [pluginPath],
    rules,
  };
}

/**
 * The enabled rules as printable lines: `name` or `name {options}`, sorted, for `tools/lint.ts --rules`.
 * (`bun lint --print-config` does not list the rules of `jsPlugins`, so it is not used.)
 */
export function describeRules(options: RulesOptions): string[] {
  return Object.entries(bunConfig(options).rules)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([name, setting]) => {
      const [level, ...opts] = Array.isArray(setting) ? setting : [setting];
      return `${level === "error" ? "" : level + " "}${name}${
        opts.length ? " " + opts.map((o) => JSON.stringify(o)).join(" ") : ""
      }`;
    });
}

/**
 * Files that still carry a file-wide `no-explicit-any` (migration debt: they were ported from untyped
 * JS). The rule `deno-internal/no-file-wide-any` forbids it everywhere else and reports a listed file
 * that no longer has one, so this list only shrinks.
 */
export const ALLOWED_FILE_WIDE_ANY: string[] = [];

/**
 * Rules on top of Deno's set: ESLint's `eslint:recommended` and typescript-eslint's `recommended` and
 * `eslint-recommended` configs (the part that needs no types) that Deno's list lacked.
 * Left out on purpose: `prefer-rest-params` (the WebIDL overloads read `arguments` to keep `Function.length`), `no-undef` (tsc does it, typescript-eslint turns it off too) and `@typescript-eslint/no-unused-vars`
 * (the core rule above carries our options). `no-array-constructor` and `require-await` are the typescript-eslint
 * ones (`require-await` is type-aware, see TYPE_AWARE_RULES; without types the core rule stays).
 */
const EXTRA_RULES = [
  "@typescript-eslint/no-array-constructor",
  "@typescript-eslint/no-duplicate-enum-values",
  "@typescript-eslint/no-empty-object-type",
  "@typescript-eslint/no-non-null-asserted-optional-chain",
  "@typescript-eslint/no-require-imports",
  "@typescript-eslint/no-unnecessary-type-constraint",
  "@typescript-eslint/no-unsafe-declaration-merging",
  "@typescript-eslint/no-unsafe-function-type",
  "@typescript-eslint/no-unused-expressions",
  "@typescript-eslint/no-wrapper-object-types",
  "@typescript-eslint/triple-slash-reference",
  "no-constant-binary-expression",
  "no-empty-static-block",
  "no-loss-of-precision",
  "no-misleading-character-class",
  "no-new-native-nonconstructor",
  "no-nonoctal-decimal-escape",
  "no-sparse-arrays",
  "no-unassigned-vars",
  "no-unexpected-multiline",
  "no-unsafe-optional-chaining",
  "no-unused-private-class-members",
  "no-useless-assignment",
  "no-useless-backreference",
  "no-useless-catch",
  "no-useless-escape",
  "preserve-caught-error",
  "prefer-spread",
];

/**
 * Rules that need type information (`bun lint --type-aware`, only for the files of tsconfig.json:
 * `ext/` and `runtime/js/`). typescript-eslint's `recommended-type-checked` minus the `no-unsafe-*` family
 * (`no-unsafe-assignment`, `-member-access`, `-argument`, `-return`, `-call`: about 2100 findings, because
 * `ext:core/ops` classes and the webidl converters are typed `any`; revisit once libs/core/ops.d.ts is typed),
 * plus the zero-finding and cheap rules of `strict-type-checked`. Not taken from `strict-type-checked`:
 * `no-unnecessary-condition`, `no-useless-default-assignment` and `no-unnecessary-boolean-literal-compare` (the
 * runtime checks what user code passes in, whatever the declared types say), `no-non-null-assertion`,
 * `no-confusing-void-expression` and `no-invalid-void-type` (style, hundreds of findings), and `unbound-method`
 * (`const f = Proto.method` followed by `FunctionPrototypeCall(f, ...)` is the primordials style),
 * `no-unnecessary-type-conversion` (`!!(options.x ?? false)` and `String(x)` coerce what user code passes, whatever the declared type),
 * `restrict-template-expressions` and `no-base-to-string` (the runtime stringifies `unknown` values on purpose,
 * as WebIDL and the error messages require).
 */
const TYPE_AWARE_RULES = [
  "@typescript-eslint/await-thenable",
  "@typescript-eslint/no-array-delete",
  "@typescript-eslint/no-deprecated",
  "@typescript-eslint/no-duplicate-type-constituents",
  "@typescript-eslint/no-floating-promises",
  "@typescript-eslint/no-for-in-array",
  "@typescript-eslint/no-implied-eval",
  "@typescript-eslint/no-meaningless-void-operator",
  "@typescript-eslint/no-misused-promises",
  "@typescript-eslint/no-misused-spread",
  "@typescript-eslint/no-mixed-enums",
  "@typescript-eslint/no-redundant-type-constituents",
  "@typescript-eslint/no-unnecessary-template-expression",
  "@typescript-eslint/no-unnecessary-type-arguments",
  "@typescript-eslint/no-unnecessary-type-assertion",
  "@typescript-eslint/no-unsafe-enum-comparison",
  "@typescript-eslint/no-unsafe-unary-minus",
  "@typescript-eslint/prefer-promise-reject-errors",
  "@typescript-eslint/prefer-return-this-type",
  "@typescript-eslint/related-getter-setter-pairs",
  "@typescript-eslint/require-await",
  "@typescript-eslint/restrict-plus-operands",
  "@typescript-eslint/return-await",
  "@typescript-eslint/use-unknown-in-catch-callback-variable",
];

const ENABLED_DENO_RULES = [
  "adjacent-overload-signatures",
  "ban-ts-comment",
  "ban-types",
  "ban-untagged-todo",
  "camelcase",
  "constructor-super",
  "for-direction",
  "getter-return",
  "guard-for-in",
  "no-async-promise-executor",
  "no-case-declarations",
  "no-class-assign",
  "no-compare-neg-zero",
  "no-cond-assign",
  "no-console",
  "no-const-assign",
  "no-constant-condition",
  "no-control-regex",
  "no-debugger",
  "no-delete-var",
  "no-dupe-args",
  "no-dupe-class-members",
  "no-dupe-else-if",
  "no-dupe-keys",
  "no-duplicate-case",
  "no-empty",
  "no-empty-character-class",
  "no-empty-interface",
  "no-empty-pattern",
  "no-ex-assign",
  "no-explicit-any",
  "no-extra-boolean-cast",
  "no-extra-non-null-assertion",
  "no-fallthrough",
  "no-func-assign",
  "no-global-assign",
  "no-import-assign",
  "no-inner-declarations",
  "no-invalid-regexp",
  "no-irregular-whitespace",
  "no-misused-new",
  "no-namespace",
  "no-new-symbol",
  "no-obj-calls",
  "no-octal",
  "no-prototype-builtins",
  "no-redeclare",
  "no-regex-spaces",
  "no-self-assign",
  "no-setter-return",
  "no-shadow-restricted-names",
  "no-this-alias",
  "no-this-before-super",
  "no-unreachable",
  "no-unsafe-finally",
  "no-unsafe-negation",
  "no-unused-labels",
  "no-unused-vars",
  "no-var",
  "no-with",
  "prefer-as-const",
  "prefer-const",
  "prefer-namespace-keyword",
  "require-await",
  "require-yield",
  "use-isnan",
  "valid-typeof",
];
