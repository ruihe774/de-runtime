// Issue 37105: structuredClone validates the transfer list after serialization
// and detaches buffers on failure. Original repro from the issue (plain JS,
// no removed tooling), run unchanged.
function attempt(value, transfer) {
  try {
    structuredClone(value, { transfer });
    return 'no error';
  } catch (error) {
    return error.name;
  }
}
let reads = 0;
const counted = { get value() { reads++; return 1; } };
const throwing = { get value() { throw new Error('marker'); } };

let buffer = new ArrayBuffer(4);
console.log('getter throws:', attempt(throwing, [buffer]), buffer.byteLength);
buffer = new ArrayBuffer(4);
console.log('function value:', attempt({ fn() {} }, [buffer]), buffer.byteLength);
buffer = new ArrayBuffer(4);
console.log('invalid entry after buffer:', attempt(1, [buffer, {}]), buffer.byteLength);
console.log('invalid entry:', attempt(counted, [{}]), reads);
console.log('invalid entry, getter throws:', attempt(throwing, [{}]));
reads = 0;
buffer = new ArrayBuffer(4);
console.log('duplicate entry:', attempt(counted, [buffer, buffer]), reads, buffer.byteLength);
