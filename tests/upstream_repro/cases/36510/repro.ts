// denoland/deno#36510: inspecting the bare `.prototype` of a subclass of the
// event classes throws because the privateCustomInspect `evaluate` check is a
// prototype-chain membership test the bare prototype satisfies.
class MyEvent extends Event {}
class MyErrorEvent extends ErrorEvent {}
class MyCloseEvent extends CloseEvent {}
class MyMessageEvent extends MessageEvent {}
class MyCustomEvent extends CustomEvent {}
class MyProgressEvent extends ProgressEvent {}

const cases = [
  ["Event", new MyEvent("x")],
  ["ErrorEvent", new MyErrorEvent("error")],
  ["CloseEvent", new MyCloseEvent("close")],
  ["MessageEvent", new MyMessageEvent("message")],
  ["CustomEvent", new MyCustomEvent("custom")],
  ["ProgressEvent", new MyProgressEvent("progress")],
];

for (const [name, instance] of cases) {
  // Exact shape from the issue: inspect the prototype of an instance of a
  // subclass, i.e. the subclass's bare `.prototype` object.
  const proto = Object.getPrototypeOf(instance);
  try {
    console.log(`--- ${name} prototype ---`);
    console.log(proto);
  } catch (e) {
    console.log(`${name}: THREW ${e.name}: ${e.message}`);
  }
}

// Positive control: inspecting a real constructed instance still works.
try {
  console.log("--- control: ErrorEvent instance ---");
  console.log(new ErrorEvent("error", { message: "hello" }));
} catch (e) {
  console.log(`control THREW ${e.name}: ${e.message}`);
}
