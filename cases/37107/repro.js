// Adapted from denoland/deno#37107: only interfaces retained by de-runtime.
// ImageBitmap/OffscreenCanvas/ImageBitmapRenderingContext/Storage/WebGPU are
// removed from this fork, so they are omitted.
const tag = (value) => Object.prototype.toString.call(value);
const ownTag = (value) => Object.hasOwn(value, Symbol.toStringTag);

const results = [];
function report(name, instance, prototype) {
  results.push({
    name,
    instanceTag: tag(instance),
    ownInstanceTag: ownTag(instance),
    prototypeTag: tag(prototype),
    ownPrototypeTag: ownTag(prototype),
  });
}

const channel = new BroadcastChannel("test");
report("BroadcastChannel", channel, BroadcastChannel.prototype);
channel.close();

report("CloseEvent", new CloseEvent("test"), CloseEvent.prototype);
report("CustomEvent", new CustomEvent("test"), CustomEvent.prototype);
report("ErrorEvent", new ErrorEvent("error"), ErrorEvent.prototype);
report("MessageEvent", new MessageEvent("message"), MessageEvent.prototype);
report("ProgressEvent", new ProgressEvent("progress"), ProgressEvent.prototype);

const rejection = Promise.resolve();
rejection.catch(() => {});
report(
  "PromiseRejectionEvent",
  new PromiseRejectionEvent("rejectionhandled", {
    promise: rejection,
    reason: undefined,
  }),
  PromiseRejectionEvent.prototype,
);

report("Navigator", navigator, Navigator.prototype);

// EventSource: loopback-only and immediately closed; the constructor itself
// is what we need for the tag check.
try {
  const source = new EventSource("http://127.0.0.1:9/");
  report("EventSource", source, EventSource.prototype);
  source.close();
} catch (error) {
  results.push({ name: "EventSource", constructorError: String(error) });
}

// Worker: module worker from a blob URL, immediately terminated. Avoids a
// local file read permission and any repository fixture.
const blob = new Blob(["self.close();"], { type: "text/javascript" });
const worker = new Worker(URL.createObjectURL(blob), { type: "module" });
report("Worker", worker, Worker.prototype);
worker.terminate();

// Subclass tag shadowing: the issue notes the instance class field hides a
// user subclass's Symbol.toStringTag getter.
class MyEvent extends CustomEvent {
  get [Symbol.toStringTag]() {
    return "MyEvent";
  }
}
const custom = new MyEvent("test");
results.push({
  name: "MyEvent extends CustomEvent",
  instanceTag: tag(custom),
  ownInstanceTag: ownTag(custom),
});

for (const result of results) {
  console.log(JSON.stringify(result));
}
