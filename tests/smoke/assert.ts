// Tiny assertion helpers so the smoke tests have no external dependencies.
export function assert(cond: unknown, msg = "assertion failed"): asserts cond {
  if (!cond) throw new Error(msg);
}
export function assertEquals<T>(actual: T, expected: T, msg = "") {
  const a = JSON.stringify(actual),
    e = JSON.stringify(expected);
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

/** The filesystem path of a file: URL (also on Windows, where `pathname` is `/C:/...`). */
export function fromFileUrl(url: URL | string): string {
  const path = decodeURIComponent(new URL(url).pathname);
  return /^\/[A-Za-z]:/.test(path) ? path.slice(1) : path;
}

/** The file: URL (as a string) of an absolute path, `C:\x` on Windows included. */
export function toFileUrl(path: string): string {
  path = path.replaceAll("\\", "/");
  return `file://${path.startsWith("/") ? "" : "/"}${path}`;
}
