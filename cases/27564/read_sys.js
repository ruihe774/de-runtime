// Claim 1 of issue 27564: a path-scoped read grant does not match a sysfs file.
const raw = await Deno.readFile("/sys/devices/system/cpu/online");
const text = new TextDecoder().decode(raw);
console.log("sysfs read ok: " + JSON.stringify(text.trim()));
