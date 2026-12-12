// Positive control: worker explicitly terminates itself.
console.log("worker: calling self.close()");
self.close();
