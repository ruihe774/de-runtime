# Permission broker

A permission broker is a separate process that decides every permission check of a de-runtime process. Without a broker,
the `--allow-*`/`--deny-*` flags and the terminal prompt decide; with one, the broker alone does. It lets a supervisor
(a sandbox manager, an audit service, an IDE) apply a policy that the process being supervised cannot change, and log
every access.

The mechanism comes from upstream Deno (`DENO_PERMISSION_BROKER_PATH`, unstable there). The wire format is upstream's, with
two additions, the `kill` object of signal requests (see [Signals](#signals)) and the `spawn` object of spawn requests
(see [Subprocesses](#subprocesses)). A broker written for upstream Deno works unchanged.

## Activation

Set `DENO_PERMISSION_BROKER_PATH` in the environment of `de-runtime run` or `de-runtime eval`:

- Linux and macOS: the path of a Unix domain socket the broker listens on.
- Windows: the full name of a named pipe, `\\.\pipe\<name>`. A busy pipe is waited for.

The runtime connects once, at startup, before any script runs, and keeps the connection until it exits. It exits with
**code 87** when it cannot connect, loses the connection, reads a line that is not a valid response, or gets a response
whose `id` is not the request's or whose `result` is neither `allow` nor `deny`. There is no fallback to the flags, so a
broker that dies takes the supervised process with it.

The broker is process-wide: the main worker and every Web Worker share the one connection, and requests are serialized by a
lock. A worker's own `permissions` option does not matter, because the broker decides every check anyway.

Web Workers are not a separate trust domain under a broker: a request carries no worker identity, so the broker cannot tell
the main worker from a Web Worker, or one Web Worker from another. This is deliberate. Workers share the process, the
connection and the environment, and a script can run the same code in any of them, so a policy keyed on worker identity
could be sidestepped. To isolate code, run it in a separate process: its `pid` identifies it. (The only trace of the requesting worker is `child` in [Signals](#signals):
it is true only for a child spawned by the worker that sends the signal.)

A subprocess started with `Deno.Command` inherits the environment unless the parent changes it. A de-runtime child that
inherits `DENO_PERMISSION_BROKER_PATH` opens its own connection, so the broker must accept several connections; the `pid`
field tells the requesters apart. A child started with a different or no `DENO_PERMISSION_BROKER_PATH` is not under this
broker (spawning it is itself a `run` check, so a broker that wants to contain children must deny or filter spawns).

## What changes when a broker is set

- Every permission check is sent to the broker, in the order the script makes them. Nothing is cached: the same access asked
  twice is sent twice, and a denial is not remembered.
- Flags (`-A`, `--allow-*`, `--deny-*`, `--ignore-*`) are accepted but not consulted, and even `--allow-all` asks every time.
  The "everything is allowed" fast path is switched off.
- There are no terminal prompts, and `--no-prompt` has no effect.
- A denial raises `Deno.errors.NotCapable`. Its message is the broker's `reason` if there is one; otherwise upstream's usual
  text, `Requires read access to "/etc/passwd", run again with the --allow-read flag`, which is misleading under a broker,
  so a broker should always give a reason.
- `Deno.permissions.query()`, `request()` and `revoke()` do not talk to the broker. They report the state computed from the
  flags. Only the *checks* made by APIs do.

## Messages

The transport is a byte stream. Each message is one JSON object on one line (terminated by `\n`, no newline inside the
object). The runtime sends a request and waits for its response before sending the next on that connection, so there is at most
one request outstanding per connection and responses need no reordering. The broker may take as long as it likes; the runtime
(the thread making the check) is blocked meanwhile.

### Request

| field        | type           | meaning                                                                         |
| ------------ | -------------- | ------------------------------------------------------------------------------- |
| `v`          | number         | protocol version, always `1`                                                    |
| `pid`        | number         | pid of the requesting de-runtime process                                        |
| `id`         | number         | request number on this connection, starting at 1                                |
| `datetime`   | string         | RFC 3339 time of the request, UTC (offset `+00:00`, optional fraction up to nanoseconds)                                               |
| `permission` | string         | what kind of access, see below                                                  |
| `value`      | string or null | what is accessed, or `null` for "everything of this kind" (the "all" question)   |
| `kill`       | object         | only on a signal, see [Signals](#signals); absent otherwise                     |
| `spawn`      | object         | only on the request that names a program to spawn, see [Subprocesses](#subprocesses); absent otherwise |

`permission` is one of `read`, `write`, `net`, `env`, `sys`, `run` and `import`. (There is no `ffi`: FFI is not part of de-runtime.)

`value` by permission:

| permission | value                                                                                                                       |
| ---------- | --------------------------------------------------------------------------------------------------------------------------- |
| `read`, `write` | absolute, normalized path (`/home/me/data.json`); `null` when unrestricted access is asked |
| `net`      | `host`, or `host:port` when a port is involved; IPv6 in brackets (`[::1]:8080`); `unix:<path>` for Unix sockets; `vsock:<cid>:<port>` |
| `import`   | `host` or `host:port` of a remote module being imported (`deno.land:443`)                                                   |
| `env`      | the variable name (`HOME`); `null` to list or read the whole environment                                                     |
| `sys`      | the kind of information: `hostname`, `osRelease`, `osUptime`, `loadavg`, `networkInterfaces`, `systemMemoryInfo`, `uid`, `gid`, `cpus`, `homedir`, `getegid`, `statfs`, `getPriority`, `setPriority`, `userInfo`, `setegid`, `seteuid`, `setgid`, `setuid`, `ca`, `umask`, `inspector` |
| `run`      | the program as the runtime resolved it (a path, or the bare name when it is not found on `PATH`); `null` in the two cases of [Subprocesses](#subprocesses) and [Signals](#signals) |

Example:

```json
{"v":1,"pid":4242,"id":3,"datetime":"2026-12-05T10:00:00.123456+00:00","permission":"read","value":"/etc/hosts"}
```

### Response

```json
{"id": 3, "result": "allow"}
{"id": 4, "result": "deny", "reason": "reading /etc is not allowed"}
```

| field    | type   | meaning                                                         |
| -------- | ------ | --------------------------------------------------------------- |
| `id`     | number | the `id` of the request being answered (required, must match)   |
| `result` | string | `allow` or `deny` (required)                                    |
| `reason` | string | optional; on `deny`, becomes the message of the `NotCapable` error |

Unknown fields are ignored in both directions, which is how `kill` could be added without a new version.

JSON Schemas of both messages are published by upstream at `cli/schemas/permission-broker-request.v1.json` and
`permission-broker-response.v1.json` in `denoland/deno`.

## Subprocesses

`Deno.Command` (and `Deno.run`) asks in two steps:

1. `run` with `value: null`: "is running everything allowed?". If the broker allows it, the spawn goes ahead and nothing
   more is asked: the program is never named, and nothing about the environment is checked, because a broker that allows
   this has given up controlling what runs. (Without a broker, the same shortcut skips the rule that refuses `LD_*` and
   `DYLD_*` environment variables unless run is fully allowed.)
2. If the broker denies it, a spawn whose environment sets an `LD_*` or `DYLD_*` variable (they can make a program load
   arbitrary code) is refused with `NotCapable` and no further question is asked. Otherwise the runtime asks `run` with the
   program (`value: "/bin/true"`) and a `spawn` object; denying that fails the spawn.

A broker that wants per-program control therefore denies the null question and decides on the named request.

The `spawn` object says how the program will be run. This is de-runtime's addition:

```json
{"v":1,"pid":4242,"id":8,"datetime":"…","permission":"run","value":"/bin/echo",
 "spawn":{"args":["a b","--flag"],"cwd":"/","env":{"HOME":"/home/me","PATH":"/usr/bin"}}}
```

| field  | meaning                                                                                                                  |
| ------ | ------------------------------------------------------------------------------------------------------------------------ |
| `args` | the arguments, without the program itself (`Deno.Command`'s `args`)                                                        |
| `env`  | the environment the program will get, resolved: the runtime's own environment (including what the script changed with `Deno.env.set()`; nothing at all with `clearEnv`) with the `env` option applied. The broker needs no state to see it. It may hold secrets, so treat the broker's log like the environment itself. Text that is not UTF-8 is converted lossily, see below |
| `cwd`  | the absolute, normalized working directory the program starts in (the `cwd` option, or the runtime's)                      |

Bytes that are not valid UTF-8 in a name or a value are replaced with U+FFFD, so the broker sees text that differs from what
the child gets. For a value that is all that changes. For a name there is a second effect, a collision: two names that differ
only in their invalid bytes become the same string, and the broker sees one entry where the child gets two.

Only a variable inherited from the process's own environment can be affected: a script can only set names and values that are
valid UTF-8, and it cannot override or delete an inherited one it cannot spell. The environment's author is the party that
launched de-runtime, usually the one that set up the broker, so a script cannot use this to hide a variable.

The null question never carries `spawn`: it asks whether running everything is allowed, and a broker that allows it is never
asked about the program, its arguments or its environment. `Deno.run()` sends the same object (its `cmd` minus the first
element as `args`).

## Signals

`Deno.kill()` (and `Deno.Process.kill()`) to a pid other than the runtime's own is a single `run` request with `value: null`
and a `kill` object. This is de-runtime's addition:

```json
{"v":1,"pid":4242,"id":7,"datetime":"…","permission":"run","value":null,
 "kill":{"targetPid":1234,"signal":"SIGTERM","child":true}}
```

So a `run` request with a null value and no `kill` is the first step of a spawn, and one with `kill` is a signal. A broker
that ignores `kill` (one written for upstream) sees a null `run` request either way and has to allow it for signals to work,
which also allows every spawn.

| field       | meaning                                                                                                    |
| ----------- | ---------------------------------------------------------------------------------------------------------- |
| `targetPid` | the pid signalled. Negative: the process group of that id; `0` is the caller's own process group and `-1` is every process the caller may signal |
| `signal`    | the canonical name (`SIGTERM`; the alias `SIGIOT` is `SIGABRT`), the same on every platform. A number with no name on the platform (`Deno.kill(pid, 0)`, the aliveness check, or an invalid number) is its decimal string: `"0"`, `"9999"`. A name that is not a signal (`"SIGFOO"`, or `"sigterm"`: names are case sensitive) is sent as written. Such a signal is asked about anyway, as in upstream, and fails with a `TypeError` or `EINVAL` after the broker allowed it |
| `child`     | whether the target is a live child of the requesting worker: spawned by it and not yet waited for. The pid of a child that has been waited for is not one, so a reused pid is not mistaken for it. A process group is never a child (`child` is `false`), not even the group of a child that leads one |

Not sent to the broker: a signal to the runtime's own pid, and `ChildProcess.kill()` (it holds the child's handle, which is
the capability, and was checked when the child was spawned).

On Windows every signal that is accepted (`SIGINT`, `SIGTERM`, `SIGKILL`, `SIGQUIT`, `SIGABRT`) terminates the process, and
`0` only checks that it is alive, so a policy that tells those names apart has no effect there.

## Other behaviour

- Loading a remote module asks `import` (the host).
- The audit log of upstream (`DENO_AUDIT_PERMISSIONS`) is not part of de-runtime; the broker is the audit mechanism.

## A minimal broker

A broker that allows reads under `/tmp` and everything else except signals to non-children, in de-runtime itself
(`de-runtime run -A broker.ts /tmp/broker.sock`; then `DENO_PERMISSION_BROKER_PATH=/tmp/broker.sock de-runtime run script.ts`):

```ts
const listener = Deno.listen({ transport: "unix", path: Deno.args[0] });

async function serve(conn: Deno.Conn) {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let pending = "";
  for await (const chunk of conn.readable) {
    pending += decoder.decode(chunk, { stream: true });
    let end;
    while ((end = pending.indexOf("\n")) >= 0) {
      const request = JSON.parse(pending.slice(0, end));
      pending = pending.slice(end + 1);
      const ok = request.kill
        ? request.kill.child
        : request.permission !== "read" || request.value?.startsWith("/tmp/");
      const response = ok
        ? { id: request.id, result: "allow" }
        : { id: request.id, result: "deny", reason: "not allowed by policy" };
      await conn.write(encoder.encode(JSON.stringify(response) + "\n"));
    }
  }
}

for await (const conn of listener) serve(conn).catch(() => {});
```

The broker's own process is not under any broker. A real policy should also refuse `net` and `read`/`write` access to the
broker's own socket.

`tests/smoke/perm_broker.ts` is a working example that checks the signal protocol.

## Where it lives

- `runtime/permissions/broker.rs`: the connection, request and response types, exit code 87.
- `runtime/permissions/ipc_pipe.rs`: the Unix socket and Windows named pipe client.
- `runtime/permissions/lib.rs`: every check passes through `PermissionState::check`, which asks the broker first;
  `check_run_kill` is the signal check.
- `ext/process/lib.rs`: `op_kill` and the set of live children behind `kill.child`.
- `cli/main.rs`: reads `DENO_PERMISSION_BROKER_PATH` and installs the broker.
