/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// Fd-based chmod/chown, exposed on Deno.FsFile under Deno.x.symbols, re-check
// write permission against the opened file. Port of upstream's
// tests/specs/permission/node_fd_ops_fchmod_fchown (node:fs, skipped there).
import { assert } from "./assert.ts";

const [mode, target] = Deno.args;
const { chmod, chmodSync, chown, chownSync } = Deno.x.symbols;
const { uid, gid } = Deno.statSync(target);

// A read-only open needs no write access, so only the fd-based calls are
// checked against --deny-write.
using file = Deno.openSync(target, { read: true });

const syncResult = (fn) => {
  try {
    fn();
    return "ok";
  } catch (e) {
    return e.name;
  }
};
const asyncResult = (p) =>
  p.then(
    () => "ok",
    (e) => e.name,
  );

const results = {
  chmodSync: syncResult(() => file[chmodSync](0o600)),
  chmod: await asyncResult(file[chmod](0o600)),
  chownSync: syncResult(() => file[chownSync](uid, gid)),
  chown: await asyncResult(file[chown](uid, gid)),
};
const expected = mode === "denied" ? "NotCapable" : "ok";
for (const [name, result] of Object.entries(results)) {
  assert(result === expected, `${name}: expected ${expected}, got ${result}`);
}
const fileMode = Deno.statSync(target).mode & 0o777;
assert(
  fileMode === (mode === "denied" ? 0o644 : 0o600),
  `mode: ${fileMode.toString(8)}`,
);

if (mode === "allowed") {
  assert(Object.isFrozen(Deno.x), "Deno.x must be frozen");
  assert(Object.isFrozen(Deno.x.symbols), "Deno.x.symbols must be frozen");
  for (const [name, sym] of Object.entries(Deno.x.symbols)) {
    // Keys of Intl (v8BreakIterator) and of Worker (ref, unref), not FsFile.
    if (["v8BreakIterator", "ref", "unref"].includes(name)) continue;
    assert(typeof sym === "symbol", `${name} must be a symbol`);
    const desc = Object.getOwnPropertyDescriptor(Deno.FsFile.prototype, sym);
    assert(typeof desc?.value === "function", `FsFile lacks ${name}`);
    assert(!desc.enumerable, `${name} must not be enumerable`);
  }
  assert(Object.keys(file).length === 0, "no enumerable own keys on FsFile");
}
console.log("ok");
