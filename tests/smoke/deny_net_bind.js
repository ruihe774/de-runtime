/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// Native-API port of tests/specs/permission/deny_net_node_tcp_wrap_bind_resolved_ip
// (raw process.binding("tcp_wrap")). --deny-net=127.0.0.1,[::1] must block a
// listener whose hostname resolves to a denied address, so the check has to run
// after resolution too. Run with --allow-net --deny-net=127.0.0.1,[::1].
import { assert } from "./assert.ts";

function denied(hostname) {
  try {
    Deno.listen({ hostname, port: 0 }).close();
    return "allowed";
  } catch (e) {
    return e instanceof Deno.errors.NotCapable
      ? "denied"
      : `${e.name}: ${e.message}`;
  }
}

const names =
  Deno.args[0] === "numeric"
    ? ["2130706433", "0x7f000001"]
    : ["127.0.0.1", "::1", "localhost"];
for (const name of names) {
  assert(denied(name) === "denied", `${name}: ${denied(name)}`);
}
console.log("ok");
