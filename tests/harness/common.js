// Copyright 2018-2026 the Deno authors. MIT license.

// Helpers shared by tests/harness/main.ts and tests/specs_runner/main.js.

/** The path of a file: URL, with forward slashes (`C:/x/` on Windows, where `pathname` is `/C:/x/`). */
export function fileUrlToPath(url) {
  const path = decodeURIComponent(new URL(url).pathname);
  return /^\/[A-Za-z]:/.test(path) ? path.slice(1) : path;
}

const root = fileUrlToPath(new URL("../../", import.meta.url));

// The number of `ready:` lines tests/util/server prints once it is fully up
// (TEST_SERVERS_COUNT in tests/util/server/servers/mod.rs).
const SERVER_READY_LINES = 25;

/** A `--jobs` value: an integer >= 1. Returns an error message otherwise. */
export function parseJobs(value) {
  const n = Number(value);
  if (value === undefined || !Number.isInteger(n) || n < 1) {
    return {
      error: `--jobs needs an integer >= 1, got ${value ?? "no value"}`,
    };
  }
  return { jobs: n };
}

/**
 * Runs a command to completion and returns its output and status, killing it
 * after `timeoutMs`.
 *
 * The child runs in a session (and process group) of its own (`detached`), and
 * a timeout kills that whole group. Killing only the child is not enough: a
 * process it started (a test's `sleep`) inherits the pipes and would keep the
 * read going until it exits. Should something outside the group (a process that
 * started its own session) still hold the pipes, the reads are cancelled shortly
 * after the kill.
 *
 * `options` are `Deno.Command` options; stdout/stderr are read only if "piped".
 * With `stdin: "piped"`, `input` (a string) is written to it and it is closed;
 * `input: null` leaves it open (no EOF, like a terminal nobody types into).
 */
export async function runWithTimeout(command, options, timeoutMs, input = "") {
  // Windows has no sessions or process groups to kill: `taskkill /T` takes the process tree.
  const windows = Deno.build.os === "windows";
  const child = new Deno.Command(command, {
    ...options,
    detached: !windows,
  }).spawn();
  const write = async () => {
    if (options.stdin !== "piped" || input === null) return;
    const w = child.stdin.getWriter();
    await w.write(new TextEncoder().encode(input)).catch(() => {});
    await w.close().catch(() => {});
  };
  const readers = [];
  const read = async (stream) => {
    const reader = stream.getReader();
    readers.push(reader);
    const chunks = [];
    for (;;) {
      const { value, done } = await reader.read().catch(() => ({ done: true }));
      if (done) break;
      chunks.push(value);
    }
    const bytes = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
    let offset = 0;
    for (const c of chunks) {
      bytes.set(c, offset);
      offset += c.length;
    }
    return new TextDecoder().decode(bytes);
  };
  let timedOut = false;
  let cancelTimer;
  const timer = setTimeout(() => {
    timedOut = true;
    try {
      if (windows) {
        new Deno.Command("taskkill", {
          args: ["/T", "/F", "/PID", String(child.pid)],
          stdin: "null",
          stdout: "null",
          stderr: "null",
        }).outputSync();
      } else {
        Deno.kill(-child.pid, "SIGKILL");
      }
    } catch {
      /* the group is gone already */
    }
    cancelTimer = setTimeout(() => {
      for (const r of readers) r.cancel().catch(() => {});
    }, 2000);
  }, timeoutMs);
  const [stdout, stderr, status] = await Promise.all([
    options.stdout === "piped" ? read(child.stdout) : "",
    options.stderr === "piped" ? read(child.stderr) : "",
    child.status,
    write(),
  ]);
  clearTimeout(timer);
  clearTimeout(cancelTimer);
  return { stdout, stderr, status, timedOut };
}

/**
 * Starts tests/util/server (its stderr goes to target/test_server.log) and
 * resolves once all its servers are listening.
 */
export async function startServer(path) {
  const log = await Deno.open(`${root}target/test_server.log`, {
    write: true,
    create: true,
    truncate: true,
  });
  const child = new Deno.Command(path, {
    stdout: "piped",
    stderr: "piped",
  }).spawn();
  child.stderr.pipeTo(log.writable).catch(() => {});
  const reader = child.stdout.pipeThrough(new TextDecoderStream()).getReader();
  let ready = 0;
  let pending = "";
  while (ready < SERVER_READY_LINES) {
    const { value, done } = await reader.read();
    if (done) {
      throw new Error(
        "the test server exited before it was ready " +
          "(ports in use? a stale test_server may still be running); " +
          "see target/test_server.log",
      );
    }
    pending += value;
    const lines = pending.split("\n");
    pending = lines.pop();
    ready += lines.filter((l) => l.startsWith("ready:")).length;
  }
  // Keep draining so the server never blocks on a full pipe.
  (async () => {
    while (!(await reader.read()).done);
  })();
  return child;
}

/**
 * Whether the kernel offers vsock loopback (cid 1, the vsock_loopback module;
 * e.g. GitHub-hosted runners have none). Probed with Python, independently of
 * the runtime under test, so that a vsock bug in the runtime fails the vsock
 * tests instead of skipping them. Throws if the probe fails for any reason but
 * the capability being absent (see probe_vsock.py).
 * Resolves to `{ available: true }` or `{ available: false, why }`.
 */
export async function probeVsock() {
  // Windows has no AF_VSOCK sockets (and Python's `socket` lacks the constant there).
  if (Deno.build.os === "windows") {
    return { available: false, why: "vsock is not available on Windows" };
  }
  let out;
  try {
    out = await new Deno.Command("python3", {
      args: [`${root}tests/harness/probe_vsock.py`],
      stdout: "piped",
      stderr: "piped",
    }).output();
  } catch (e) {
    throw new Error(`could not run python3 to probe vsock: ${e}`, { cause: e });
  }
  const text = (b) => new TextDecoder().decode(b).trim();
  if (out.code === 0) return { available: true };
  if (out.code === 3) return { available: false, why: text(out.stdout) };
  throw new Error(
    `the vsock probe failed (exit ${out.code}): ${text(out.stdout)} ${text(
      out.stderr,
    )}`,
  );
}
