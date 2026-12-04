// Issue 35024: Web Worker postMessage receive path (main-side loop), bounded.
self.onmessage = (event) => {
  const data = event.data;
  if (typeof data === "number") {
    self.postMessage(data + 1);
  } else if (data && data.burst) {
    for (let i = 0; i < data.burst; i++) self.postMessage(i);
  }
};
