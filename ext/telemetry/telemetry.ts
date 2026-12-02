// Copyright 2018-2026 the Deno authors. MIT license.

// Inert stub of the OpenTelemetry bindings. Tracing, metrics and propagation
// are permanently disabled; the exports exist so callers need no changes.

// deno-lint-ignore-file no-explicit-any
(function () {
const { internals, primordials } = __bootstrap;
const { Symbol } = primordials;

const DID_NOT_ENTER = Symbol("DID_NOT_ENTER");

function noop(..._args: any[]) {}

const otelState = {
  TRACING_ENABLED: false,
  METRICS_ENABLED: false,
  PROPAGATORS: [] as any[],
  getOtelSpan: undefined as ((span: object) => undefined) | undefined,
};

const ContextManager = { active: noop };
const builtinTracer = () => ({ startSpan: noop });

internals.__telemetry = {
  builtinTracer,
  ContextManager,
  DID_NOT_ENTER,
  enterSpan: noop,
  exitSpan: noop,
  PROPAGATORS: otelState.PROPAGATORS,
  restoreSnapshot: noop,
  TRACING_ENABLED: false,
};

return {
  otelState,
  enterSpan: noop,
  exitSpan: noop,
  currentSnapshot: noop,
  restoreSnapshot: noop,
  ContextManager,
  builtinTracer,
  bootstrap: noop,
};
})();
