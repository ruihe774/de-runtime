// Issue 36598 control C: user prepareStackTrace that calls getFileName on a
// normal stack (no throwing Array.prototype accessor).
const old = Error.prepareStackTrace;
Error.prepareStackTrace = (error, stack) => {
  for (let i = 0; i < stack.length; i++) {
    const file = stack[i].getFileName();
  }
  return "custom";
};
const e = new Error("x");
console.log("stack:", e.stack);
Error.prepareStackTrace = old;
