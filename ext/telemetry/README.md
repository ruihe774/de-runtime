# `deno_telemetry`

Inert stub of upstream's OpenTelemetry extension. De-runtime does not export
telemetry; tracing and metrics are always disabled. Only the crate and the
extension name are kept, so that the runtime bootstrap stays close to upstream.
There is no JS: `ext/http`, `ext/fetch` and the bootstrap do not know about
spans.
