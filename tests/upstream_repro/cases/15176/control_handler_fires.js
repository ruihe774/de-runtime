// Positive control: with evaluation complete, beforeunload is dispatched.
globalThis.onbeforeunload = () => {
  console.log("beforeunload fired");
};
console.log("evaluation complete");
