// Issue 30528 platform analogue (Linux): the original repro copies from a
// Windows UNC path (\\networked\file.json). On Linux that string is an
// ordinary relative filename, so this only shows the Windows path/permission
// code cannot be exercised here. Run from the case directory with
// --allow-read/--allow-write limited to it.
const src = "\\\\networked\\file.json";
const dst = "temp-copy.json";
try {
  Deno.copyFileSync(src, dst);
  console.log(`copied: ${Deno.readTextFileSync(dst).trim()}`);
} catch (error) {
  console.log(`error name=${error.name}`);
  console.log(`error message=${error.message}`);
}
