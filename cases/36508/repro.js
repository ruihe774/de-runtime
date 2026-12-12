class UIEvent extends Event {
  constructor(type, init) {
    super(type, {
      bubbles: init?.bubbles ?? false,
      cancelable: init?.cancelable ?? false,
      composed: false,
    });
  }
}

const e = new UIEvent("click", { bubbles: true, cancelable: true });

console.log("== instance ==");
console.log(e); // works per issue

console.log("== prototype object ==");
console.log(Object.getPrototypeOf(e)); // throws per issue

console.log("done");
