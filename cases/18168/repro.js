// Issue 18168 platform analogue (Linux): the process's stdout is a
// write-only pty slave (like CONOUT$ opened with {write:true} on Windows).
// Ask Deno.isatty() about that fd. The reported defect is Windows-specific:
// GetConsoleMode (used by std IsTerminal there) requires GENERIC_READ.
console.error(JSON.stringify({
  os: Deno.build.os,
  where: "Deno.stdout redirected to O_WRONLY pty slave",
  writeOnlyIsatty: Deno.isatty(Deno.stdout.rid),
}));
