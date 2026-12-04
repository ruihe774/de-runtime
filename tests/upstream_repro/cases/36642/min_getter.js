Object.defineProperty(Array.prototype, "0", { get() { throw new Error("zero-getter"); } });
throw new Error("outer");
