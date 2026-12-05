/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// Native-API port of tests/specs/permission/node_pipe_wrap_net_perm and
// node_pipe_wrap_no_perms (which drive process.binding("pipe_wrap")). A unix
// socket is a filesystem entry and a network primitive: path sockets need
// read/write plus --allow-net; abstract sockets (Linux, leading NUL) have no
// filesystem entry, so --allow-net alone suffices.
import { assert } from "./assert.ts";

const [mode, dir] = Deno.args; // dir: where a path socket would be created
const tag = `${Deno.pid}-${Math.random().toString(36).slice(2)}`;
const path = `${dir}/de-unix-net-perm-${tag}.sock`;

function code(fn) {
  try {
    const v = fn();
    v?.close?.();
    return "ok";
  } catch (e) {
    return e.name;
  }
}
const listen = (p) => () => Deno.listen({ transport: "unix", path: p });
const connect = (p) => async () => {
  try {
    (await Deno.connect({ transport: "unix", path: p })).close();
    return "ok";
  } catch (e) {
    return e.name;
  }
};

if (mode === "deny-net") {
  // read/write granted, net denied: both directions must be refused.
  assert(code(listen(path)) === "NotCapable", "listen must be denied");
  assert((await connect(path)()) === "NotCapable", "connect must be denied");
  assert(
    code(listen(`\0de-unix-net-perm-${tag}`)) === "NotCapable",
    "abstract listen must be denied",
  );
  assert(
    (await connect(`\0de-unix-net-perm-${tag}`)()) === "NotCapable",
    "abstract connect must be denied",
  );
} else if (mode === "no-perms") {
  assert(code(listen(path)) === "NotCapable", "listen must be denied");
  assert(code(listen("/etc/hosts")) === "NotCapable", "listen /etc/hosts");
} else if (mode === "abstract") {
  // --allow-net only, no fs permissions.
  assert(code(listen(`\0de-unix-net-perm-${tag}`)) === "ok", "abstract ok");
  assert(code(listen(path)) === "NotCapable", "path socket must be denied");
} else {
  throw new Error("unknown mode " + mode);
}
console.log("ok");
