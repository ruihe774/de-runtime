/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// Fd-based file ops re-check permissions against the path the file was opened
// with and its resolved path (see check_opened_file in ext/fs/ops.rs).
import { assert } from "./assert.ts";

const [mode, target] = Deno.args;

// Opened so that the open itself passes the deny rule under test: append needs
// write access only, a plain read-only open needs read access only. Only the
// later fd-based call is then re-checked.
using file = Deno.openSync(
  target,
  mode === "deny-write" ? { read: true } : { append: true },
);

function code(fn) {
  try {
    fn();
    return "ok";
  } catch (e) {
    return e.name;
  }
}

if (mode === "deny-read") {
  assert(
    code(() => file.statSync()) === "NotCapable",
    "statSync must be denied",
  );
  assert(
    (await file.stat().then(
      () => "ok",
      (e) => e.name,
    )) === "NotCapable",
    "stat must be denied",
  );
} else if (mode === "deny-write") {
  assert(
    code(() => file.utimeSync(0, 0)) === "NotCapable",
    "utimeSync must be denied",
  );
  assert(
    (await file.utime(0, 0).then(
      () => "ok",
      (e) => e.name,
    )) === "NotCapable",
    "utime must be denied",
  );
  assert(Deno.statSync(target).mtime.getTime() !== 0, "mtime changed");
} else {
  assert(code(() => file.statSync()) === "ok", "statSync must work");
  assert(code(() => file.utimeSync(0, 0)) === "ok", "utimeSync must work");
}
console.log("ok");
