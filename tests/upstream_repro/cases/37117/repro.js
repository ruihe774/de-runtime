let reads = 0;
let outcome;
const descriptor = Object.getOwnPropertyDescriptor(Number.prototype, 'done');
Object.defineProperty(Number.prototype, 'done', {
  configurable: true,
  get() { reads++; return true; },
});
try {
  const iterable = {
    [Symbol.iterator]() {
      return { next() { return 1; } };
    },
  };
  const params = new URLSearchParams(iterable);
  outcome = 'accepted: ' + JSON.stringify(String(params));
} catch (error) {
  outcome = error.name;
} finally {
  if (descriptor) Object.defineProperty(Number.prototype, 'done', descriptor);
  else delete Number.prototype.done;
}
console.log(JSON.stringify({ outcome, reads }));
