# Permission broker protocol

Set `DENO_PERMISSION_BROKER_PATH` to the path of a Unix socket and de-runtime
connects to it at startup (exit code 87 if it cannot connect, or later loses
the connection or gets a malformed answer). Every permission check is then sent
to the broker, which decides alone: the `--allow-*`/`--deny-*` flags and the
prompts are not consulted, and even `--allow-all` asks every time. The wire
format is the one of upstream Deno; the `kill` object below is the only
addition, and brokers written for upstream ignore it.

## Messages

One JSON object per line in each direction, one request outstanding at a time.

Request:

| field        | meaning                                                       |
| ------------ | ------------------------------------------------------------- |
| `v`          | protocol version, always `1`                                  |
| `pid`        | pid of the requesting de-runtime process                      |
| `id`         | request number, starting at 1                                 |
| `datetime`   | RFC 3339 time of the request                                  |
| `permission` | `read`, `write`, `net`, `env`, `sys`, `run`, `ffi`, `import`       |
| `value`      | what is accessed (path, host, name...), or `null` for "all"   |
| `kill`       | only on a signal (below)                                      |

Response: `{"id": <request id>, "result": "allow" | "deny", "reason"?: string}`.
The `reason` of a denial becomes the message of the `NotCapable` error.

## `run`

A spawn (`Deno.Command`, `Deno.run`) asks in two steps:

1. `run` with `value: null`: "is running everything allowed?". If the broker
   allows it, the spawn goes ahead and no more is asked: the program is never
   named, and nothing about the environment is checked, because a broker that
   allows this has given up controlling what runs.
2. If the broker denies it, `run` with the program (`value: "/bin/true"`).
   Denying that fails the spawn.

A signal sent with `Deno.kill()` (or `Deno.Process.kill()`) to a pid other
than the runtime's own is a single `run` request with `value: null` and a
`kill` object:

```json
{"v":1,"pid":4242,"id":7,"datetime":"…","permission":"run","value":null,
 "kill":{"targetPid":1234,"signal":"SIGTERM","child":true}}
```

So a `run` request with a null value and no `kill` is a spawn's step 1, and
one with `kill` is a signal. A broker that ignores `kill` (one written for
upstream) sees a null `run` request either way and has to allow it for
signals to work, which also allows every spawn.

- `targetPid`: the pid signalled. Negative: the process group of that id.
  `0` is the caller's own process group and `-1` is every process the caller
  may signal. A group is never a child (`child` is `false`), not even the
  group of a child that leads one.
- `signal`: the canonical name (`SIGTERM`; the alias `SIGIOT` is
  `SIGABRT`), the same on every platform, unlike the numbers. A number with
  no name on the platform (`Deno.kill(pid, 0)`, the aliveness check, or an
  invalid number) is its decimal string: `"0"`, `"9999"`. A name that is not
  a signal (`"SIGFOO"`, or `"sigterm"`: names are case sensitive) is sent as
  written. Such a signal is asked about anyway, as in upstream, and fails with
  a `TypeError` or `EINVAL` after the broker allowed it.
- `child`: whether the target is a live child of the requesting worker, that
  is, spawned by it and not yet waited for. The pid of a child that has been
  waited for is not one, so a reused pid is not mistaken for it.

Not sent to the broker: a signal to the runtime's own pid, and
`ChildProcess.kill()` (it holds the child's handle, which is the
capability).

On Windows every signal that is accepted (`SIGINT`, `SIGTERM`, `SIGKILL`,
`SIGQUIT`, `SIGABRT`) terminates the process, and `0` only checks that it is
alive, so a policy that tells those names apart has no effect there.
