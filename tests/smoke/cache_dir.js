/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// Where remote modules are cached: DE_RUNTIME_DIR (made absolute at startup,
// so Deno.chdir() does not move it), else an absolute XDG_CACHE_HOME, else
// ~/.cache; empty values and a relative XDG_CACHE_HOME are ignored.
// Needs the module server of run.sh on 127.0.0.1:18431.
const dir = await Deno.makeTempDir();
await Deno.writeTextFile(
  `${dir}/main.js`,
  `Deno.chdir("/"); await import("http://127.0.0.1:18431/remote.ts");`,
);
async function run(env) {
  const out = await new Deno.Command(Deno.execPath(), {
    args: [
      "run",
      "--allow-read=/",
      "--allow-import=127.0.0.1:18431",
      "main.js",
    ],
    cwd: dir,
    env,
  }).output();
  if (out.code !== 0) throw new Error(new TextDecoder().decode(out.stderr));
}
function cached(path) {
  try {
    return [...Deno.readDirSync(`${dir}/${path}`)].length > 0;
  } catch {
    return false;
  }
}
await run({ DE_RUNTIME_DIR: "rel" });
await run({ DE_RUNTIME_DIR: "", XDG_CACHE_HOME: `${dir}/xdg` });
// The home directory is $HOME on Unix and %USERPROFILE% on Windows.
await run({
  DE_RUNTIME_DIR: "",
  XDG_CACHE_HOME: "relxdg",
  HOME: `${dir}/home`,
  USERPROFILE: `${dir}/home`,
});
console.log(
  cached("rel"),
  cached("xdg/de-runtime"),
  cached("home/.cache/de-runtime"),
  cached("relxdg"),
);
await Deno.remove(dir, { recursive: true });
