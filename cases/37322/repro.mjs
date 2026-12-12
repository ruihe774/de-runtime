// repro.mjs — pull() enqueues "b" and "c" and then throws.
// Without tee, "b" and "c" go straight to pending reads. Through a tee branch, "c" is still in the
// source queue when the error discards it, so the third read must reject.
function makeSource() {
  let n = 0;
  return new ReadableStream({
    start(c) { c.enqueue('a'); },
    pull(c) { if (n++) return; c.enqueue('b'); c.enqueue('c'); throw 'T'; },
  }, { highWaterMark: 0 });
}
async function readThree(stream) {
  const reader = stream.getReader();
  const out = await Promise.allSettled([reader.read(), reader.read(), reader.read()]);
  return out.map((o) => (o.status === 'fulfilled' ? `ok:${o.value.value}` : `err:${o.reason}`)).join(' ');
}
const plain = await readThree(makeSource());
const teed = await readThree(makeSource().tee()[1]);
console.log(`without tee: expected ok:a ok:b ok:c, actual ${plain}`);
console.log(`tee branch:  expected ok:a ok:b err:T, actual ${teed}`);
