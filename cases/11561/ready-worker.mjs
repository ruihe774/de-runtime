self.postMessage("ready");
self.onmessage = (msg) => {
  self.postMessage(msg.data);
};
