// Issue 18598: Deno.stat on Windows app execution aliases (reparse points).
// The environment is Linux, so the Windows alias mechanism cannot be created.
// This probe records the platform and shows the nearest generic distinction
// (stat follows a link, lstat does not) on a dangling symlink prepared in the
// case directory. It is NOT an app execution alias, and no os error 1920 can
// occur on Linux.
console.log("Deno.build.os:", Deno.build.os, "arch:", Deno.build.arch);
const path = new URL("./alias.exe", import.meta.url).pathname;
try {
  const st = await Deno.lstat(path);
  console.log("lstat ok: isFile=", st.isFile, "isSymlink=", st.isSymlink, "size=", st.size);
} catch (e) {
  console.log("lstat error:", e.constructor.name + ": " + e.message);
}
try {
  const st = await Deno.stat(path);
  console.log("stat ok: isFile=", st.isFile, "size=", st.size);
} catch (e) {
  console.log("stat error:", e.constructor.name + ": " + e.message);
}
console.log("RESULT: platform is not Windows; app execution alias semantics not testable here");
