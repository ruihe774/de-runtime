// Issue 27102: writableStreamDefaultControllerGetChunkSize's undefined
// strategy-size-algorithm case catches the TypeError from calling undefined and
// then attempts to error the already-erroring stream (whatwg/streams#1333).
// The reporter states it is probably not observable through the public API.
//
// This probe tries to observe it: write after the stream is closing/closed,
// which is when the controller's algorithms have been cleared and the size
// algorithm is undefined. After the fix the promise should still reject, but
// internally GetChunkSize returns 1 without invoking anything.
const log = [];
function note(label, value) {
  log.push(`${label}: ${value}`);
  console.log(`${label}: ${value}`);
}

// Case A: write after writer.close() has been called (stream closing).
{
  const ws = new WritableStream({ write() {} });
  const writer = ws.getWriter();
  await writer.close();
  try {
    await writer.write("x");
    note("A write after close", "unexpectedly resolved");
  } catch (e) {
    note("A write after close rejected", `${e.constructor.name}: ${e.message}`);
  }
}

// Case B: write after abort() (stream errored; storedError is the abort reason).
{
  const ws = new WritableStream({ write() {} });
  const writer = ws.getWriter();
  const reason = new Error("boom");
  await writer.abort(reason);
  try {
    await writer.write("x");
    note("B write after abort", "unexpectedly resolved");
  } catch (e) {
    note("B write after abort rejected", `${e.constructor.name}: ${e.message} (same storedError=${e === reason})`);
  }
}

// Case C: a chunk whose strategy size algorithm throws while the stream is
// writable; this is the *defined* behavior and must keep erroring the stream.
{
  const sizeError = new Error("size failed");
  const ws = new WritableStream(
    { write() {} },
    {
      size() {
        throw sizeError;
      },
    },
  );
  const writer = ws.getWriter();
  try {
    await writer.write("x");
    note("C throwing size", "unexpectedly resolved");
  } catch (e) {
    note("C throwing size rejected", `${e.constructor.name}: ${e.message} (same=${e === sizeError})`);
  }
}

// Case D: confirm that no "cannot call undefined"-style TypeError is ever
// exposed by any write attempt used here.
const exposed = log.filter((l) =>
  /cannot read|not a function|undefined is not/i.test(l)
);
console.log(`RESULT: ${exposed.length === 0 ? "no undefined-call TypeError observable" : "observed: " + exposed.join("; ")}`);
Deno.exit(exposed.length === 0 ? 0 : 1);
