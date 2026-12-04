// Issue 37196: at-target dispatch should invoke capture listeners before
// non-capture listeners, regardless of registration order.
const results = [];

function scenario(label, bubbles, registrations) {
  const target = new EventTarget();
  const seen = [];
  for (const [kind, capture] of registrations) {
    target.addEventListener("test", () => seen.push(kind), capture);
  }
  target.dispatchEvent(new Event("test", { bubbles }));
  results.push({ label, seen: seen.slice() });
}

// Reported case: bubble registered first, capture second.
scenario("bubble-first,bubbles=true", true, [
  ["bubble", false],
  ["capture", true],
]);
// Same with a non-bubbling event (listeners at AT_TARGET still run).
scenario("bubble-first,bubbles=false", false, [
  ["bubble", false],
  ["capture", true],
]);
// Reverse registration order: both orders should be ["capture","bubble"].
scenario("capture-first,bubbles=true", true, [
  ["capture", true],
  ["bubble", false],
]);

console.log(JSON.stringify(results, null, 2));
