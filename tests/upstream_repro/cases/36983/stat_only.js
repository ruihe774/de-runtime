// Read-path probe: the file's mtime is set with nanosecond precision by
// Python before this runs; Deno.statSync reports a Date (millisecond unit).
const f = new URL("./work/f", import.meta.url);
const st = Deno.statSync(f);
console.log("statSync.mtime.getTime() =", st.mtime.getTime());
console.log("statSync.mtime ISO       =", st.mtime.toISOString());
