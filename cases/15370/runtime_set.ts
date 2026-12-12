// Issue 15370 runtime-set variant: Deno.env.set("TZ", ...) at runtime,
// which exercises the fork's date-time-configuration-change hook.
console.log("before:", new Date().toString());
Deno.env.set("TZ", Deno.args[0]);
console.log("after:", new Date().toString());
console.log(`offsetMinutes=${new Date().getTimezoneOffset()}`);
