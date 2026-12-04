// Echo every message back (ping-pong), and acknowledge a "done" sentinel
// after counting a one-way burst.
self.onmessage = (e) => {
  const m = e.data;
  if (m && m.done) {
    self.postMessage({ done: true, count: m.count });
    return;
  }
  self.postMessage(m);
};
self.postMessage({ ready: true });
