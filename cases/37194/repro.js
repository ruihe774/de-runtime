// Issue 37194: DOM CustomEventInit.detail defaults to null.
// Observed contract: absent / {} / {detail: undefined} => null;
// explicit values (including object identity) preserved; null init dict
// should not throw (Web IDL dictionary conversion of null is empty dict).
const show = (label, fn) => {
  try {
    const value = fn();
    console.log(`${label} -> ${typeof value} ${JSON.stringify(value)}`);
  } catch (error) {
    console.log(`${label} -> ${error.name}: ${error.message}`);
  }
};

show("absent", () => new CustomEvent("test").detail);
show("empty dict", () => new CustomEvent("test", {}).detail);
show("detail undefined", () => new CustomEvent("test", { detail: undefined }).detail);
show("null init", () => new CustomEvent("test", null).detail);
show("detail null", () => new CustomEvent("test", { detail: null }).detail);
show("detail 0", () => new CustomEvent("test", { detail: 0 }).detail);
show("detail false", () => new CustomEvent("test", { detail: false }).detail);

const obj = { a: 1 };
const ev = new CustomEvent("test", { detail: obj });
console.log(`identity -> ${ev.detail === obj}`);
