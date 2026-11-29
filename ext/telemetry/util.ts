// Copyright 2018-2026 the Deno authors. MIT license.

// Inert stub: span helpers are never reached because tracing is disabled.

// deno-lint-ignore-file no-explicit-any
(function () {
const { internals } = __bootstrap;

function noop(..._args: any[]) {}

internals.__telemetryUtil = {
  updateSpanFromClientResponse: noop,
  updateSpanFromError: noop,
  updateSpanFromRequest: noop,
};

return {
  updateSpanFromRequest: noop,
  updateSpanFromClientResponse: noop,
  updateSpanFromServerResponse: noop,
  updateSpanFromError: noop,
};
})();
