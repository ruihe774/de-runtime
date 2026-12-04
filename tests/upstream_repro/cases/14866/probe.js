// Issue 14866: Deno.kill SIGBREAK / pid 0 changes (Windows-specific).
// Benign probe on this Linux build: no signal is delivered to this or any
// other process. The pid is far outside any valid range, signal 0 only runs
// the existence check.
function check(label, fn) {
  try {
    fn();
    console.log(`${label}: OK`);
  } catch (e) {
    console.log(`${label}: ${e.name}: ${e.message}`);
  }
}

check("kill(999999999, SIGBREAK)", () => Deno.kill(999999999, "SIGBREAK"));
check("kill(999999999, SIGINT)", () => Deno.kill(999999999, "SIGINT"));
check("kill(0, signal 0)", () => Deno.kill(0, 0));
