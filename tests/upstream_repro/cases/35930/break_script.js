// Script run under --inspect-brk by cdp_probe.js. The first statement is
// where V8 must pause; both lines should appear in stdout only after
// Debugger.resume.
console.log("script started after breakpoint");
console.log("script finished");
