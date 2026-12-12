// Short positive control for the #37232 mechanism: accessing `.stack`
// goes through libs/core/error.rs::format_stack_trace, but the formatted
// result is small, so it must not panic.
const e = new Error("short message");
e.name = "ShortName";
console.log("stack length:", e.stack.length);
console.log("stack starts:", e.stack.split("\n")[0]);
