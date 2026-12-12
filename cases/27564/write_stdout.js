// Claim 2 of issue 27564: a path-scoped write grant does not match /dev/stdout.
await Deno.writeTextFile("/dev/stdout", "hello from /dev/stdout\n");
console.log("stdout write ok");
