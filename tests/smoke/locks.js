/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// Web Locks API: navigator.locks request/query, sharing, queues, ifAvailable,
// steal, abort, error paths and lock-name escaping.
import { assert, assertEquals, assertRejects } from "./assert.ts";

const locks = navigator.locks;

function deferred() {
  let resolve;
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
}

function assertTypeError(fn, what) {
  let err;
  try {
    fn();
  } catch (e) {
    err = e;
  }
  assert(err instanceof TypeError, `${what}: expected a TypeError, got ${err}`);
}

// Constructors are illegal, and the prototypes are branded.
assertTypeError(() => new LockManager(), "new LockManager()");
assertTypeError(() => new Lock(), "new Lock()");
{
  const getter = Object.getOwnPropertyDescriptor(Lock.prototype, "name").get;
  assertTypeError(() => getter.call({}), "Lock.prototype.name brand check");
  const query = Object.getOwnPropertyDescriptor(
    LockManager.prototype,
    "query",
  ).value;
  await assertRejects(() => query.call({}), "TypeError");
}

// request(name, callback): the callback runs with a held Lock and its return
// value is forwarded.
{
  assertEquals(
    await locks.request("basic", (lock) => {
      assertEquals(lock.name, "basic");
      assertEquals(lock.mode, "exclusive");
      return 42;
    }),
    42,
  );

  // request(name, options, callback): shared mode.
  assertEquals(
    await locks.request("basic", { mode: "shared" }, (lock) => {
      assertEquals(lock.name, "basic");
      assertEquals(lock.mode, "shared");
      return "shared";
    }),
    "shared",
  );

  // An empty/undefined options dictionary uses the defaults.
  assertEquals(
    await locks.request("basic", undefined, (lock) => lock.mode),
    "exclusive",
  );
}

// Argument and option validation.
{
  await assertRejects(() => locks.request("x"), "TypeError");
  await assertRejects(() => locks.request("x", {}), "TypeError");
  await assertRejects(() => locks.request("x", {}, 5), "TypeError");
  // A '-' prefix is reserved.
  await assertRejects(() => locks.request("-x", () => {}), "NotSupportedError");
  // steal and ifAvailable are mutually exclusive.
  await assertRejects(
    () => locks.request("x", { steal: true, ifAvailable: true }, () => {}),
    "NotSupportedError",
  );
  // steal requires exclusive mode.
  await assertRejects(
    () => locks.request("x", { steal: true, mode: "shared" }, () => {}),
    "NotSupportedError",
  );
  // A signal cannot be combined with steal or ifAvailable.
  await assertRejects(
    () =>
      locks.request(
        "x",
        { steal: true, signal: new AbortController().signal },
        () => {},
      ),
    "NotSupportedError",
  );
  await assertRejects(
    () =>
      locks.request(
        "x",
        { ifAvailable: true, signal: new AbortController().signal },
        () => {},
      ),
    "NotSupportedError",
  );
  // Dictionary conversion errors.
  await assertRejects(
    () => locks.request("x", { mode: "nope" }, () => {}),
    "TypeError",
  );
  await assertRejects(
    () => locks.request("x", { signal: {} }, () => {}),
    "TypeError",
  );
  await assertRejects(() => locks.request("x", 5, () => {}), "TypeError");
}

// A queued request waits until the holder's callback finishes.
{
  const held = deferred();
  const first = locks.request("queue", async () => {
    await held.promise;
    return "first";
  });
  let secondRan = false;
  const second = locks.request("queue", () => {
    secondRan = true;
    return "second";
  });
  // The second callback is not invoked while the first lock is held.
  await Promise.resolve();
  assertEquals(secondRan, false);

  held.resolve();
  assertEquals(await first, "first");
  assertEquals(await second, "second");
  assertEquals(secondRan, true);
}

// Shared locks coexist; an exclusive lock waits for all of them.
{
  const held = deferred();
  let sharedCount = 0;
  const a = locks.request("shared-lock", { mode: "shared" }, async () => {
    sharedCount++;
    await held.promise;
  });
  const b = locks.request("shared-lock", { mode: "shared" }, () => {
    sharedCount++;
    return "b";
  });
  // Shared requests are granted without waiting for the other holder.
  assertEquals(sharedCount, 2);
  assertEquals(await b, "b");

  let exclusiveRan = false;
  const exclusive = locks.request("shared-lock", () => {
    exclusiveRan = true;
    return "exclusive";
  });
  await Promise.resolve();
  assertEquals(exclusiveRan, false);

  held.resolve();
  await a;
  assertEquals(await exclusive, "exclusive");
  assertEquals(exclusiveRan, true);
}

// ifAvailable yields null (running the callback) instead of waiting.
{
  const held = deferred();
  const holder = locks.request("if-available", async () => {
    await held.promise;
  });
  let sawLock = "unset";
  assertEquals(
    await locks.request("if-available", { ifAvailable: true }, (lock) => {
      sawLock = lock;
      return "not-available";
    }),
    "not-available",
  );
  assertEquals(sawLock, null);
  // Shared mode can be blocked by an exclusive holder too.
  assertEquals(
    await locks.request(
      "if-available",
      { ifAvailable: true, mode: "shared" },
      (lock) => lock,
    ),
    null,
  );
  // Another name is available while the first is held.
  assertEquals(
    await locks.request(
      "if-available-other",
      { ifAvailable: true },
      (lock) => lock.name,
    ),
    "if-available-other",
  );

  held.resolve();
  await holder;
  // Once free, ifAvailable grants the lock.
  assertEquals(
    await locks.request(
      "if-available",
      { ifAvailable: true },
      (lock) => lock.name,
    ),
    "if-available",
  );
}

// steal: the holder's request rejects with AbortError, the stealer runs.
{
  const held = deferred();
  const holder = locks.request("steal", async () => {
    await held.promise;
    return "held";
  });
  const stolen = locks.request("steal", { steal: true }, () => "stolen");
  await assertRejects(() => holder, "AbortError");
  assertEquals(await stolen, "stolen");
  held.resolve();
}

// steal leaves normal pending requests queued; the stealer is granted first.
{
  const held = deferred();
  const holder = locks.request("steal-queue", async () => {
    await held.promise;
  });
  let queuedRan = false;
  const queued = locks.request("steal-queue", () => {
    queuedRan = true;
    return "queued";
  });
  await Promise.resolve();
  assertEquals(queuedRan, false);

  const heldByStealer = deferred();
  const stealer = locks.request("steal-queue", { steal: true }, async () => {
    await heldByStealer.promise;
    return "stealer";
  });
  await assertRejects(() => holder, "AbortError");
  assertEquals(queuedRan, false);

  heldByStealer.resolve();
  assertEquals(await stealer, "stealer");
  assertEquals(await queued, "queued");
  assertEquals(queuedRan, true);
  held.resolve();
}

// A callback that returns immediately still observes a concurrent steal
// (request() re-checks synchronously).
{
  const holder = locks.request("steal-fast", () => "fast");
  const stealer = locks.request(
    "steal-fast",
    { steal: true },
    () => "stole-fast",
  );
  await assertRejects(() => holder, "AbortError");
  assertEquals(await stealer, "stole-fast");
}

// AbortSignal: aborting a queued request rejects it and dequeues it.
{
  const held = deferred();
  const holder = locks.request("abort-queue", async () => {
    await held.promise;
  });
  const ac = new AbortController();
  let ran = false;
  const pending = locks.request("abort-queue", { signal: ac.signal }, () => {
    ran = true;
  });
  await Promise.resolve();
  ac.abort();
  await assertRejects(() => pending, "AbortError");
  assertEquals(ran, false);
  // The aborted request is gone from the queue.
  const q = await locks.query();
  assertEquals(q.pending.filter((l) => l.name === "abort-queue").length, 0);

  held.resolve();
  await holder;
  // The lock is free afterwards.
  assertEquals(await locks.request("abort-queue", () => "free"), "free");
}

// Abort with a custom reason rejects with that reason.
{
  const held = deferred();
  const holder = locks.request("abort-reason", async () => {
    await held.promise;
  });
  const ac = new AbortController();
  const reason = new Error("custom reason");
  const pending = locks.request(
    "abort-reason",
    { signal: ac.signal },
    () => {},
  );
  await Promise.resolve();
  ac.abort(reason);
  let err;
  try {
    await pending;
  } catch (e) {
    err = e;
  }
  assertEquals(err, reason);
  held.resolve();
  await holder;
}

// A signal aborted synchronously after an immediately granted request still
// aborts (and the lock is released).
{
  const ac = new AbortController();
  const pending = locks.request(
    "abort-granted",
    { signal: ac.signal },
    () => "ran",
  );
  ac.abort();
  await assertRejects(() => pending, "AbortError");
  assertEquals(await locks.request("abort-granted", () => "again"), "again");
}

// A pre-aborted signal throws its reason without running the callback.
{
  const ac = new AbortController();
  ac.abort("pre-aborted");
  let ran = false;
  let err;
  try {
    await locks.request("pre-aborted", { signal: ac.signal }, () => {
      ran = true;
    });
  } catch (e) {
    err = e;
  }
  assertEquals(err, "pre-aborted");
  assertEquals(ran, false);
}

// query() reports held and pending locks with the requesting client id.
{
  const held = deferred();
  const holder = locks.request("query-lock", { mode: "shared" }, async () => {
    await held.promise;
  });
  const pending = locks.request(
    "query-lock",
    { mode: "exclusive" },
    () => "granted",
  );
  const q = await locks.query();
  const qHeld = q.held.filter((l) => l.name === "query-lock");
  const qPending = q.pending.filter((l) => l.name === "query-lock");
  assertEquals(qHeld.length, 1);
  assertEquals(qHeld[0].mode, "shared");
  assertEquals(qPending.length, 1);
  assertEquals(qPending[0].mode, "exclusive");
  assertEquals(typeof qHeld[0].clientId, "string");
  assertEquals(qHeld[0].clientId, qPending[0].clientId);

  held.resolve();
  await holder;
  assertEquals(await pending, "granted");
}

// Lone surrogates and the escape marker survive the UTF-8 op boundary, and
// distinct JS names stay distinct.
{
  const lone = "lock-\uD800-name";
  const escape = "lock-\uE000-name";
  const pair = "lock-\u{1F600}-name";
  const held = deferred();
  const holder = locks.request(lone, async (lock) => {
    assertEquals(lock.name, lone);
    await held.promise;
  });
  const escapeHeld = deferred();
  const escapeHolder = locks.request(escape, async (lock) => {
    assertEquals(lock.name, escape);
    await escapeHeld.promise;
  });
  const pairHolder = locks.request(pair, (lock) => {
    assertEquals(lock.name, pair);
    return pair;
  });
  assertEquals(await pairHolder, pair);

  const q = await locks.query();
  assertEquals(
    q.held.some((l) => l.name === lone),
    true,
  );
  assertEquals(
    q.held.some((l) => l.name === escape),
    true,
  );

  // The replacement character is a different name from a lone surrogate.
  assertEquals(
    await locks.request(
      "lock-\uFFFD-name",
      { ifAvailable: true },
      (lock) => lock !== null,
    ),
    true,
  );
  // The same lone-surrogate name is not available.
  assertEquals(
    await locks.request(lone, { ifAvailable: true }, (lock) => lock),
    null,
  );

  held.resolve();
  await holder;
  escapeHeld.resolve();
  await escapeHolder;
}

// Workers share the process-wide lock manager with the main thread.
{
  const worker = new Worker(
    "data:text/javascript," +
      encodeURIComponent(`
        let release;
        self.onmessage = (e) => {
          if (e.data === "request") {
            navigator.locks.request("worker-lock", async (lock) => {
              postMessage("held:" + lock.name);
              await new Promise((r) => (release = r));
              return "done";
            }).then(() => postMessage("released"));
          } else if (e.data === "release") {
            release();
          }
        };
      `),
    { type: "module" },
  );
  const messages = [];
  const waiters = [];
  worker.onmessage = (e) => {
    const waiter = waiters.shift();
    if (waiter) waiter(e.data);
    else messages.push(e.data);
  };
  // eslint-disable-next-line no-inner-declarations -- function declaration inside a block is hoisted and used by the handlers above it in the same block
  function nextMessage() {
    if (messages.length) return Promise.resolve(messages.shift());
    return new Promise((r) => waiters.push(r));
  }
  worker.postMessage("request");
  assertEquals(await nextMessage(), "held:worker-lock");

  // The main thread cannot take it: ifAvailable yields null.
  assertEquals(
    await locks.request("worker-lock", { ifAvailable: true }, (lock) => lock),
    null,
  );
  // A plain request waits for the worker to release.
  let mainRan = false;
  const mainRequest = locks.request("worker-lock", (lock) => {
    mainRan = true;
    assertEquals(lock.mode, "exclusive");
    return "main";
  });
  await Promise.resolve();
  assertEquals(mainRan, false);

  worker.postMessage("release");
  assertEquals(await nextMessage(), "released");
  assertEquals(await mainRequest, "main");
  assertEquals(mainRan, true);
  worker.terminate();
}

console.log("ok");
