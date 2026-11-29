# `deno_telemetry`

Inert stub of upstream's OpenTelemetry extension. De-runtime does not export
telemetry; tracing and metrics are always disabled. The crate, extension and
`ext:deno_telemetry/{telemetry,util}.ts` modules are kept (as no-ops) so that
`ext/http`, `ext/fetch` and the runtime bootstrap stay close to upstream.
