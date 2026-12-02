// deno-lint-ignore-file no-console
// Documents the surface that the minimal runtime intentionally does not have.
import { assertEquals } from "./assert.ts";
const g = globalThis as Record<string, unknown>;
const d = Deno as unknown as Record<string, unknown>;
for (
  const name of [
    "openKv",
    "cron",
    "dlopen",
    "telemetry",
    "bundle",
    "UnsafePointer",
  ]
) {
  assertEquals(typeof d[name], "undefined", `Deno.${name}`);
}
for (
  const name of [
    "caches",
    "localStorage",
    "sessionStorage",
    "GPU",
    "OffscreenCanvas",
    "ImageBitmap",
    "process",
    "Buffer",
    "setImmediate",
  ]
) {
  assertEquals(typeof g[name], "undefined", name);
}
for (
  const name of [
    "fetch",
    "WebSocket",
    "Worker",
    "crypto",
    "setTimeout",
    "structuredClone",
    "BroadcastChannel",
  ]
) {
  assertEquals(typeof g[name] !== "undefined", true, name);
}
console.log("ok");
