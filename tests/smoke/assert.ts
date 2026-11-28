// Tiny assertion helpers so the smoke tests have no external dependencies.
export function assert(cond: unknown, msg = "assertion failed"): asserts cond {
  if (!cond) throw new Error(msg);
}
export function assertEquals<T>(actual: T, expected: T, msg = "") {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${msg} expected ${e}, got ${a}`);
}
export async function assertRejects(fn: () => Promise<unknown>, name?: string) {
  try {
    await fn();
  } catch (e) {
    if (name) assertEquals((e as Error).name, name, "error name");
    return;
  }
  throw new Error("expected a rejection");
}
