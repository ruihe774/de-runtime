/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
import { assert, assertEquals } from "./assert.ts";

const exe = Deno.execPath();

async function readAll(stream) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let text = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    text += decoder.decode(value);
  }
  return text;
}

// output(): captures stdout/stderr and reports the exit code.
{
  const out = await new Deno.Command(exe, {
    args: ["eval", "console.log('out'); console.error('err')"],
  }).output();
  assertEquals(new TextDecoder().decode(out.stdout).trim(), "out");
  assertEquals(new TextDecoder().decode(out.stderr).trim(), "err");
  assertEquals(out.code, 0);
  assertEquals(out.success, true);
}

// outputSync() mirrors the async variant.
{
  const out = new Deno.Command(exe, {
    args: ["eval", "console.log('sync')"],
  }).outputSync();
  assertEquals(new TextDecoder().decode(out.stdout).trim(), "sync");

  const failed = new Deno.Command(exe, {
    args: ["eval", "Deno.exit(2)"],
  }).outputSync();
  assertEquals(failed.code, 2);
  assertEquals(failed.success, false);
}

// spawn(): write stdin, read stdout/stderr, then wait.
{
  const child = new Deno.Command(exe, {
    args: [
      "eval",
      "const b = new Uint8Array(64); const n = await Deno.stdin.read(b);" +
        "console.log(new TextDecoder().decode(b.subarray(0, n)));" +
        "console.error('E')",
    ],
    stdin: "piped",
    stdout: "piped",
    stderr: "piped",
  }).spawn();

  const writer = child.stdin.getWriter();
  await writer.write(new TextEncoder().encode("hello"));
  await writer.close();

  const [stdout, stderr, status] = await Promise.all([
    readAll(child.stdout),
    readAll(child.stderr),
    child.status,
  ]);
  assertEquals(stdout.trim(), "hello");
  assertEquals(stderr.trim(), "E");
  assertEquals(status.code, 0);
}

// `null` stdio is accepted and discarded; the child exit code is reported.
{
  const child = new Deno.Command(exe, {
    args: [
      "eval",
      "console.log('discarded'); console.error('discarded'); Deno.exit(5)",
    ],
    stdin: "null",
    stdout: "null",
    stderr: "null",
  }).spawn();
  const status = await child.status;
  assertEquals(status.code, 5);
  assertEquals(status.success, false);
}

// cwd/env/clearEnv are honoured.
{
  const dir = await Deno.makeTempDir();
  try {
    const out = await new Deno.Command(exe, {
      args: [
        "eval",
        "console.log(Deno.cwd()); console.log(Deno.env.get('SMOKE_VAR'))",
      ],
      cwd: dir,
      clearEnv: true,
      env: { SMOKE_VAR: "value" },
    }).output();
    const text = new TextDecoder().decode(out.stdout);
    assert(text.includes("value"), text);
    // The child reports the cwd as it was given, which on Windows may be an
    // 8.3 short name (C:\Users\RUNNER~1\...) that realPath expands; accept either.
    const real = await Deno.realPath(dir);
    const out_ = text.toLowerCase();
    assert(
      out_.includes(real.toLowerCase()) || out_.includes(dir.toLowerCase()),
      `cwd ${real} (or ${dir}) missing from ${text}`,
    );
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

// spawn() with default (inherited) stdio.
{
  const child = new Deno.Command(exe, {
    args: ["eval", "Deno.exit(0)"],
  }).spawn();
  const status = await child.status;
  assertEquals(status.success, true);
  assertEquals(status.code, 0);
}

// A shebang-less executable script falls back to /bin/sh (Unix only).
if (Deno.build.os !== "windows") {
  const dir = await Deno.makeTempDir();
  try {
    const script = `${dir}/script`;
    await Deno.writeTextFile(script, "echo from-script\n");
    await Deno.chmod(script, 0o755);
    const out = await new Deno.Command(script).output();
    assertEquals(new TextDecoder().decode(out.stdout).trim(), "from-script");
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

// A missing binary reports NotFound.
{
  let error;
  try {
    await new Deno.Command("definitely-not-a-real-binary-xyz").output();
  } catch (e) {
    error = e;
  }
  assert(error instanceof Deno.errors.NotFound, String(error));
}

if (Deno.build.os !== "windows") {
  // kill() terminates the child and reports the signal.
  const child = new Deno.Command(exe, {
    args: ["eval", "setTimeout(() => {}, 60000)"],
    stdout: "null",
    stderr: "null",
  }).spawn();
  child.kill("SIGTERM");
  const status = await child.status;
  assertEquals(status.signal, "SIGTERM");
  assertEquals(status.success, false);

  // Killing an already-terminated child throws.
  let threw = false;
  try {
    child.kill("SIGTERM");
  } catch (e) {
    threw = e instanceof TypeError;
  }
  assert(threw, "killing a terminated child should throw");

  // An unknown signal name is rejected.
  const other = new Deno.Command(exe, {
    args: ["eval", "setTimeout(() => {}, 60000)"],
    stdout: "null",
    stderr: "null",
  }).spawn();
  threw = false;
  try {
    other.kill("SIG_NOT_A_SIGNAL");
  } catch {
    threw = true;
  } finally {
    other.kill("SIGKILL");
    await other.status;
  }
  assert(threw, "invalid signal should throw");
}

console.log("ok");
