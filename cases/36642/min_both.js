// Minimal ingredients: overwrite Array.prototype.push and define a throwing "0" getter.
Array.prototype.push = function () { throw new Error("push-overridden"); };
Object.defineProperty(Array.prototype, "0", { get() { throw new Error("zero-getter"); } });
throw new Error("outer");
