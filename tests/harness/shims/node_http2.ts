// Copyright 2018-2026 the Deno authors. MIT license.

// de-runtime has no `node:` modules. serve_test.ts imports `node:http2` at the
// top level, so without this stub the whole file (about 200 tests) would fail
// to load. Only the few tests that actually use it fail, with this error.

const unsupported = () => {
  throw new Error("node:http2 is not available in de-runtime");
};

export const connect = unsupported;
export const constants = new Proxy({}, { get: unsupported });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type IncomingHttpHeaders = any;
