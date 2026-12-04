// Issue 36598 control B: identical to the repro but without the throwing
// Array.prototype[0] accessor.
var MjsUnitAssertionError = class MjsUnitAssertionError {
  constructor(message_func) {
    let prevPrepareStackTrace = Error.prepareStackTrace;
    try {
      Error.prepareStackTrace = MjsUnitAssertionError.prepareStackTrace;
      this.stack = new Error("MjsUnitAssertionError").stack;
    } finally { }
  }
}
var failWithMessage;
MjsUnitAssertionError.prepareStackTrace = function(error, stack) {
  for (let i = 0; i < stack.length; i++) {
    let frame = stack[i];
    let file = frame.getFileName();
  }
}
failWithMessage = function failWithMessage(message) {
  throw new MjsUnitAssertionError(() => message);
}
var ones = eval("[" + Array(12 * 1024).join("1,") + 1 + "]");
console.log("completed, length:", ones.length);
