// Issue 28362: non-ASCII console.log output bytes.
// On this Linux host this only demonstrates what bytes Deno's op_print emits;
// the reported defect is on Windows consoles with a non-UTF-8 output code page.
console.log("测试");
