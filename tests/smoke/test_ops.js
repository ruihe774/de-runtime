// The test harness's permission ops (cli/test_ops.rs) are only there with
// --enable-testing-features-do-not-use: they could undo a permission revocation.
const ops = Deno[Deno.internal].core.ops;
console.log(
  ["op_pledge_test_permissions", "op_restore_test_permissions"]
    .map((name) => typeof ops[name] === "function" ? "present" : "absent")
    .join(" "),
);
