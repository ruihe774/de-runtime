// Copyright 2018-2026 the Deno authors. MIT license.

// Mapping from the `deno lint` rules this repo enables (the `recommended` tag plus
// `ban-untagged-todo`, `camelcase`, `no-console`, `guard-for-in`; minus
// `no-invalid-triple-slash-reference`) to `bun lint` rule names.

/** Deno rule -> Bun rule. Rules not listed keep their name (the ESLint core rules). */
const RENAMED = {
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

export function denoToBunRule(rule) {
  if (UNMAPPED.has(rule) || rule.startsWith("jsx-")) return null;
  return RENAMED[rule] ?? rule;
}

/**
 * The `bun lint` config equivalent to `tools/lint.js`'s deno lint run, in oxlint's JSON format
 * (`bun lint --config`). `pluginPath` is the absolute path of ./prefer_primordials.ts.
 *
 * @param {{ bootstrap: boolean, pluginPath: string }} options `bootstrap`: the runtime/ext sources, which also get
 * `prefer-primordials`. (`overrides` would do it in one run, but their globs are relative to the
 * config file and Bun applies them only with a `**` prefix, so there are two runs.)
 */
export function bunConfig({ bootstrap, pluginPath }) {
  const rules = {};
  // Deno's `recommended` tag plus ban-untagged-todo, camelcase, no-console, guard-for-in, minus
  // no-invalid-triple-slash-reference, as far as Bun has a counterpart (see UNMAPPED).
  for (const rule of ENABLED_DENO_RULES) rules[denoToBunRule(rule)] = "error";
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
    // Local rules (tools/bun_lint/prefer_primordials.ts).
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
 * The enabled rules as printable lines: `name` or `name {options}`, sorted, for `tools/lint.js --rules`.
 * (`bun lint --print-config` does not list the rules of `jsPlugins`, so it is not used.)
 */
export function describeRules(options) {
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
export const ALLOWED_FILE_WIDE_ANY = [
  "ext/fetch/20_headers.ts",
  "ext/fetch/21_formdata.ts",
  "ext/fetch/22_body.ts",
  "ext/fetch/23_request.ts",
  "ext/fetch/23_response.ts",
  "ext/fetch/26_fetch.ts",
  "ext/fetch/27_eventsource.ts",
  "ext/fs/30_fs.ts",
  "ext/http/00_serve.ts",
  "ext/http/01_http.ts",
  "ext/http/02_websocket.ts",
  "ext/io/12_io.ts",
  "ext/net/01_net.ts",
  "ext/net/02_tls.ts",
  "ext/os/40_signals.ts",
  "ext/process/40_process.ts",
  "ext/web/02_event.ts",
  "ext/web/02_structured_clone.ts",
  "ext/web/03_abort_signal.ts",
  "ext/web/06_streams.ts",
  "ext/web/13_message_port.ts",
  "ext/web/15_performance.ts",
  "ext/web/webtransport.ts",
  "ext/webidl/00_webidl.ts",
  "ext/websocket/01_websocket.ts",
  "ext/websocket/02_websocketstream.ts",
  "runtime/js/10_permissions.ts",
  "runtime/js/11_workers.ts",
  "runtime/js/97_navigator_user_agent_data.ts",
  "runtime/js/99_main.ts",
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
  "no-array-constructor",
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
