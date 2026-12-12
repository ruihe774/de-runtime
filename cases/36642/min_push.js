Array.prototype.push = function () { throw new Error("push-overridden"); };
throw new Error("outer");
