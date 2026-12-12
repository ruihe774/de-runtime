// Simulates a terminal that delivers a bare CR for Enter (raw input mode, as
// on the macOS terminal in the issue): setRaw clears ICRNL so CR is not
// translated to LF.
Deno.stdin.setRaw(true);
console.log("READY");
const answer = confirm("Continue?");
console.log("ANSWER=" + answer);
