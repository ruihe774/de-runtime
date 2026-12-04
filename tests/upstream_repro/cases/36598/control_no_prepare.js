// Issue 36598 control A: identical to the repro but without installing the
// user Error.prepareStackTrace hook.
var MjsUnitAssertionError = class MjsUnitAssertionError {
  constructor(message_func) {}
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
Object.defineProperty(Array.prototype, "0", {
  get: failWithMessage,
  set: failWithMessage
});
var ones = eval("[" + Array(12 * 1024).join("1,") + 1 + "]");
console.log("completed, length:", ones.length);
