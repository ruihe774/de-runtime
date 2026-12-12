// Issue 15370: TZ environment variable as seen by Date at startup,
// mirroring the issue's test.ts but without Deno.env (no permission needed).
console.log(new Date().toString());
console.log(`offsetMinutes=${new Date().getTimezoneOffset()}`);
