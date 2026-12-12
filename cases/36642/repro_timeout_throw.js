// Original repro from denoland/deno#36642.
var MjsUnitAssertionError = class MjsUnitAssertionError {
  constructor(message_func) {
    Error.prepareStackTrace = MjsUnitAssertionError.prepareStackTrace;
    this.stack = new Error("MjsUnitAssertionError").stack;
  }
}

var x;
var failWithMessage; // ESM is strict; declare it so the repro runs unchanged otherwise.

(function () {
  failWithMessage = function failWithMessage(message) {
    throw new MjsUnitAssertionError(()=>message);
  }

  x = function x(name_opt) {
    failWithMessage(" - " + name_opt);
  };
  MjsUnitAssertionError.prepareStackTrace = function(error, stack) {
    let filteredStack = [];
    let frame = stack[0];
    let file = frame.getFileName();
    Array.prototype.push.call(filteredStack, stack[0]);
  }
})();

Array.prototype.push = x;
Object.defineProperty(Array.prototype, "0", {
  get: x,
  //set: assertUnreachable
});

setTimeout(() => { throw new Error("boom-after-override"); }, 0);
