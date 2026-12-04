// Adapted repro for denoland/deno#29770: Deno.Command drops supplementary
// groups when uid/gid handling runs.
//
// The issue's condition is a privileged (root/container) caller, where
// libc::setgroups(0, NULL) succeeds. This unprivileged host cannot drop its
// groups, so the script also records the exact child group list; run it under
// strace (see commands.txt) to observe whether setgroups(0, NULL) is issued
// for each option combination.
//
// Usage: de-runtime run --allow-run=/usr/bin/id --allow-read=/proc/<pid>/status repro.js <mode>
const mode = Deno.args[0] ?? "plain";
const uid = parseInt(Deno.args[1] ?? "-1", 10);
const gid = parseInt(Deno.args[2] ?? "-1", 10);

const opts = {
  args: ["-G"],
  stdout: "piped",
  stderr: "piped",
};
if (uid >= 0) opts.uid = uid;
if (gid >= 0) opts.gid = gid;

console.log(`mode=${mode} uid_option=${uid} gid_option=${gid} self_groups=${await selfGroups()}`);
try {
  const out = await new Deno.Command("/usr/bin/id", opts).output();
  console.log(`child_status=${out.success ? 0 : out.code}`);
  console.log(`child_stdout=${JSON.stringify(new TextDecoder().decode(out.stdout).trim())}`);
  console.log(`child_stderr=${JSON.stringify(new TextDecoder().decode(out.stderr).trim())}`);
} catch (e) {
  console.log(`spawn_error=${e.name}: ${e.message}`);
}

async function selfGroups() {
  const out = await new Deno.Command("/usr/bin/id", { args: ["-G"], stdout: "piped" }).output();
  return new TextDecoder().decode(out.stdout).trim();
}
