// denoland/deno#37232 original reproduction, unchanged in behavior.
// name + ": " + message is too long for v8::String::new in
// libs/core/error.rs::format_stack_trace, which unwraps the None.
const long = "é".repeat(2 ** 27);
const e = new Error(long);
e.name = long;
console.log(e.stack.length);
