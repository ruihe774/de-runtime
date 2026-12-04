// Queue three messages in a single worker turn.
self.onmessage = () => {
  self.postMessage(1);
  self.postMessage(2);
  self.postMessage(3);
};
self.postMessage({ ready: true });
