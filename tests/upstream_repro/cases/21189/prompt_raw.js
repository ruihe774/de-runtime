Deno.stdin.setRaw(true);
console.log("READY");
const answer = prompt("Name?", "def");
console.log("ANSWER=" + JSON.stringify(answer));
