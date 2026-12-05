// Copyright 2018-2026 the Deno authors. MIT license.

import type { ReadableStream as ReadableStreamClass } from "ext:deno_web/06_streams.js";
import { core, primordials } from "ext:core/mod.js";
import {
  op_kill,
  op_run,
  op_run_status,
  op_spawn_child,
  op_spawn_child_ref,
  op_spawn_child_unref,
  op_spawn_kill,
  op_spawn_sync,
  op_spawn_wait,
} from "ext:core/ops";
const {
  ArrayIsArray,
  ArrayPrototypeMap,
  ArrayPrototypePush,
  ArrayPrototypeSlice,
  TypedArrayPrototypeSubarray,
  TypedArrayPrototypeSet,
  Uint8Array,
  TypeError,
  ObjectEntries,
  ObjectFreeze,
  ObjectSetPrototypeOf,
  SafeArrayIterator,
  String,
  SymbolAsyncDispose,
  ObjectPrototypeIsPrototypeOf,
  PromisePrototypeThen,
  SafePromiseAll,
  Symbol,
  TypedArrayPrototypeGetLength,
} = primordials;

const EMPTY_OPTIONS = ObjectFreeze(ObjectSetPrototypeOf({}, null));

import { FsFile, fsFileConstructorKey } from "ext:deno_fs/30_fs.js";
import { readAll } from "ext:deno_io/12_io.js";
import { assert, pathFromURL } from "ext:deno_web/00_infra.js";
import type { URL } from "ext:deno_web/00_url.js";
import { packageData } from "ext:deno_fetch/22_body.js";
import * as abortSignal from "ext:deno_web/03_abort_signal.js";
import {
  ReadableStream,
  readableStreamCollectIntoUint8Array,
  readableStreamForRidUnrefable,
  readableStreamForRidUnrefableRef,
  readableStreamForRidUnrefableUnref,
  ReadableStreamPrototype,
  writableStreamForRid,
} from "ext:deno_web/06_streams.js";

// The key for private `input` option for `Deno.Command`
const kInputOption: typeof kInputOptionSym = Symbol(
  "kInputOption",
) as unknown as typeof kInputOptionSym;
// The key for private `timeout` option for `Deno.Command`
const kTimeoutOption: typeof kTimeoutOptionSym = Symbol(
  "kTimeoutOption",
) as unknown as typeof kTimeoutOptionSym;
// The key for private `killSignal` option for `Deno.Command`
const kKillSignalOption: typeof kKillSignalOptionSym = Symbol(
  "kKillSignalOption",
) as unknown as typeof kKillSignalOptionSym;

// A destructured primordial is a plain `symbol`; these keys are unique symbols.
declare const kInputOptionSym: unique symbol;
declare const kTimeoutOptionSym: unique symbol;
declare const kKillSignalOptionSym: unique symbol;

interface SpawnOptions {
  args?: string[] | undefined;
  cwd?: string | URL | undefined;
  clearEnv?: boolean | undefined;
  env?: Record<string, string> | undefined;
  uid?: number | undefined;
  gid?: number | undefined;
  signal?: abortSignal.AbortSignal | undefined;
  stdin?: string | undefined;
  stdout?: string | undefined;
  stderr?: string | undefined;
  windowsRawArguments?: boolean | undefined;
  detached?: boolean | undefined;
  [kInputOptionSym]?: Uint8Array | undefined;
  [kTimeoutOptionSym]?: number | undefined;
  [kKillSignalOptionSym]?: string | undefined;
}

interface RunOptions {
  cmd: (string | URL)[];
  cwd?: string | undefined;
  env?: Record<string, string>;
  stdout?: string;
  stderr?: string;
  stdin?: string;
}

interface ProcessResource {
  rid: number;
  pid: number;
  stdinRid?: number | null;
  stdoutRid?: number | null;
  stderrRid?: number | null;
}

interface ChildResource {
  signal?: abortSignal.AbortSignal | undefined;
  rid: number;
  pid: number;
  stdinRid: number | null;
  stdoutRid: number | null;
  stderrRid: number | null;
  extraPipeRids: number[];
}

interface RunStatus {
  gotSignal: boolean;
  exitCode: number;
  exitSignal: number;
}

interface SpawnSyncOutput {
  pid: number;
  status: ChildStatus;
  stdout: Uint8Array | null;
  stderr: Uint8Array | null;
  killedByTimeout: boolean;
  killedByMaxBuffer: boolean;
}

// `StdioOrFd` of lib.rs: "inherit" | "piped" | "null" or a file descriptor.
type StdioArg = string | number;

// `SpawnArgs` of lib.rs (serde, camelCase); `windowsHide`, `maxBuffer` and
// the unix-only fields are optional there.
interface SpawnArgs {
  cmd: string;
  args: string[];
  cwd: string | undefined;
  clearEnv: boolean;
  env: [string, string][];
  uid?: number | undefined;
  gid?: number | undefined;
  windowsRawArguments?: boolean;
  windowsHide?: boolean;
  stdin: StdioArg;
  stdout: StdioArg;
  stderr: StdioArg;
  input?: Uint8Array | undefined;
  extraStdio: StdioArg[];
  detached: boolean;
  timeout?: number;
  killSignal?: SignalArg;
  maxBuffer?: number;
}

// `RunArgs` of lib.rs.
interface RunArgs {
  cmd: string[];
  cwd: string | undefined;
  env: [string, string][];
  stdin: StdioArg;
  stdout: StdioArg;
  stderr: StdioArg;
}

// `SignalArg` of lib.rs (untagged): a signal name or number.
type SignalArg = string | number;

type Signal =
  | "SIGABRT"
  | "SIGALRM"
  | "SIGBREAK"
  | "SIGBUS"
  | "SIGCHLD"
  | "SIGCONT"
  | "SIGEMT"
  | "SIGFPE"
  | "SIGHUP"
  | "SIGILL"
  | "SIGINFO"
  | "SIGINT"
  | "SIGIO"
  | "SIGPOLL"
  | "SIGUNUSED"
  | "SIGKILL"
  | "SIGPIPE"
  | "SIGPROF"
  | "SIGPWR"
  | "SIGQUIT"
  | "SIGSEGV"
  | "SIGSTKFLT"
  | "SIGSTOP"
  | "SIGSYS"
  | "SIGTERM"
  | "SIGTRAP"
  | "SIGTSTP"
  | "SIGTTIN"
  | "SIGTTOU"
  | "SIGURG"
  | "SIGUSR1"
  | "SIGUSR2"
  | "SIGVTALRM"
  | "SIGWINCH"
  | "SIGXCPU"
  | "SIGXFSZ";

interface ChildStatus {
  success: boolean;
  code: number;
  signal: Signal | null;
}

interface CommandStatus {
  success: boolean;
  code: number;
  signal: Signal | null;
}

interface CommandOutput extends CommandStatus {
  readonly stdout: Uint8Array<ArrayBuffer>;
  readonly stderr: Uint8Array<ArrayBuffer>;
}

function opKill(pid: number, signo: SignalArg, apiName: string) {
  op_kill(pid, signo, apiName);
}

function kill(pid: number, signo: string = "SIGTERM") {
  opKill(pid, signo, "Deno.kill()");
}

// The op results are serde values, typed `unknown` by the generated ops.d.ts;
// these casts name the shapes of ext/process/lib.rs.
function opRunStatus(rid: number) {
  return op_run_status(rid) as Promise<RunStatus>;
}

function opRun(request: RunArgs) {
  assert(request.cmd.length > 0);
  return op_run(request) as ProcessResource;
}

async function runStatus(rid: number) {
  const res = await opRunStatus(rid);

  if (res.gotSignal) {
    const signal = res.exitSignal;
    return { success: false, code: 128 + signal, signal };
  } else if (res.exitCode != 0) {
    return { success: false, code: res.exitCode };
  } else {
    return { success: true, code: 0 };
  }
}

class Process {
  declare rid: number;
  declare pid: number;
  declare stdin: FsFile | undefined;
  declare stdout: FsFile | undefined;
  declare stderr: FsFile | undefined;

  constructor(res: ProcessResource) {
    this.rid = res.rid;
    this.pid = res.pid;

    if (res.stdinRid && res.stdinRid > 0) {
      this.stdin = new FsFile(res.stdinRid, fsFileConstructorKey);
    }

    if (res.stdoutRid && res.stdoutRid > 0) {
      this.stdout = new FsFile(res.stdoutRid, fsFileConstructorKey);
    }

    if (res.stderrRid && res.stderrRid > 0) {
      this.stderr = new FsFile(res.stderrRid, fsFileConstructorKey);
    }
  }

  status() {
    return runStatus(this.rid);
  }

  async output() {
    if (!this.stdout) {
      throw new TypeError("Cannot collect output: 'stdout' is not piped");
    }
    try {
      return await readAll(this.stdout);
    } finally {
      this.stdout.close();
    }
  }

  async stderrOutput() {
    if (!this.stderr) {
      throw new TypeError("Cannot collect output: 'stderr' is not piped");
    }
    try {
      return await readAll(this.stderr);
    } finally {
      this.stderr.close();
    }
  }

  close() {
    core.close(this.rid);
  }

  kill(signo: string = "SIGTERM") {
    opKill(this.pid, signo, "Deno.Process.kill()");
  }
}

// Note: This function was soft-removed in Deno 2. Its types have been removed,
// but its implementation has been kept to avoid breaking changes.
function run({
  cmd,
  cwd = undefined,
  env = EMPTY_OPTIONS,
  stdout = "inherit",
  stderr = "inherit",
  stdin = "inherit",
}: RunOptions) {
  if (cmd[0] != null) {
    cmd = [
      pathFromURL(cmd[0]),
      ...new SafeArrayIterator(ArrayPrototypeSlice(cmd, 1)),
    ];
  }
  const res = opRun({
    cmd: ArrayPrototypeMap(cmd, String) as string[],
    cwd,
    env: ObjectEntries(env),
    stdin,
    stdout,
    stderr,
  });
  return new Process(res);
}

const illegalConstructorKey = Symbol("illegalConstructorKey");

function spawnChildInner(
  command: string | URL,
  apiName: string,
  {
    args = [],
    cwd = undefined,
    clearEnv = false,
    env = EMPTY_OPTIONS,
    uid = undefined,
    gid = undefined,
    signal = undefined,
    stdin = "null",
    stdout = "piped",
    stderr = "piped",
    windowsRawArguments = false,
    detached = false,
  }: SpawnOptions = EMPTY_OPTIONS,
) {
  const child = op_spawn_child(
    {
      cmd: pathFromURL(command),
      args: ArrayPrototypeMap(args, String),
      cwd: cwd === undefined ? undefined : pathFromURL(cwd),
      clearEnv,
      env: ObjectEntries(env),
      uid,
      gid,
      stdin,
      stdout,
      stderr,
      windowsRawArguments,
      extraStdio: [],
      detached,
    },
    apiName,
  ) as ChildResource;
  return new ChildProcess(illegalConstructorKey, {
    ...child,
    signal,
  });
}

function spawnChild(
  command: string | URL,
  options: SpawnOptions = EMPTY_OPTIONS,
) {
  return spawnChildInner(command, "Deno.Command().spawn()", options);
}

function collectOutput(readableStream: unknown) {
  if (
    !ObjectPrototypeIsPrototypeOf(
      ReadableStreamPrototype,
      readableStream as object,
    )
  ) {
    return null;
  }

  return readableStreamCollectIntoUint8Array(
    readableStream as ReadableStreamClass<Uint8Array>,
  );
}

const READ_PER_ITER = 64 * 1024;

async function readAllRid(rid: number) {
  const buffers: Uint8Array[] = [];
  try {
    while (true) {
      const buf = new Uint8Array(READ_PER_ITER);
      const nread = await core.read(rid, buf);
      if (nread === 0) break;
      ArrayPrototypePush(buffers, TypedArrayPrototypeSubarray(buf, 0, nread));
    }
  } finally {
    core.tryClose(rid);
  }
  let totalLen = 0;
  for (let i = 0; i < buffers.length; i++)
    totalLen += TypedArrayPrototypeGetLength(buffers[i]!);
  const result = new Uint8Array(totalLen);
  let offset = 0;
  for (let i = 0; i < buffers.length; i++) {
    TypedArrayPrototypeSet(result, buffers[i]!, offset);
    offset += TypedArrayPrototypeGetLength(buffers[i]!);
  }
  return result;
}

const _extraPipeRids: unique symbol = Symbol("[[_extraPipeRids]]") as never;
const _stdinRid: unique symbol = Symbol("[[stdinRid]]") as never;
const _stdoutRid: unique symbol = Symbol("[[stdoutRid]]") as never;
const _stderrRid: unique symbol = Symbol("[[stderrRid]]") as never;

class ChildProcess {
  #rid: number;
  #waitPromise: Promise<ChildStatus>;
  #waitComplete = false;

  [_extraPipeRids]: number[];
  [_stdinRid]: number | null;
  [_stdoutRid]: number | null;
  [_stderrRid]: number | null;

  #pid: number;
  get pid() {
    return this.#pid;
  }

  #stdin: ReturnType<typeof writableStreamForRid> | null = null;
  get stdin() {
    if (this.#stdin == null) {
      throw new TypeError("Cannot get 'stdin': 'stdin' is not piped");
    }
    return this.#stdin;
  }

  #stdout: ReadableStream<Uint8Array> | null = null;
  get stdout() {
    if (this.#stdout == null) {
      throw new TypeError("Cannot get 'stdout': 'stdout' is not piped");
    }
    return this.#stdout;
  }

  #stderr: ReadableStream<Uint8Array> | null = null;
  get stderr() {
    if (this.#stderr == null) {
      throw new TypeError("Cannot get 'stderr': 'stderr' is not piped");
    }
    return this.#stderr;
  }

  constructor(
    key: unknown = null,
    {
      signal,
      rid,
      pid,
      stdinRid,
      stdoutRid,
      stderrRid,
      extraPipeRids,
    }: ChildResource = null as unknown as ChildResource,
  ) {
    if (key !== illegalConstructorKey) {
      throw new TypeError("Illegal constructor");
    }

    this.#rid = rid;
    this.#pid = pid;
    this[_extraPipeRids] = extraPipeRids;
    this[_stdinRid] = stdinRid;
    this[_stdoutRid] = stdoutRid;
    this[_stderrRid] = stderrRid;

    if (stdinRid !== null) {
      this.#stdin = writableStreamForRid(stdinRid);
    }

    if (stdoutRid !== null) {
      this.#stdout = readableStreamForRidUnrefable(
        stdoutRid,
        ReadableStreamWithCollectors,
      );
    }

    if (stderrRid !== null) {
      this.#stderr = readableStreamForRidUnrefable(
        stderrRid,
        ReadableStreamWithCollectors,
      );
    }

    const onAbort = () => {
      try {
        this.kill("SIGTERM");
      } catch {
        // Ignore the error for https://github.com/denoland/deno/issues/27112
      }
    };
    signal?.[abortSignal.add](onAbort);
    const waitPromise = op_spawn_wait(this.#rid) as Promise<ChildStatus>;
    this.#waitPromise = waitPromise;
    this.#status = PromisePrototypeThen(waitPromise, (res: ChildStatus) => {
      signal?.[abortSignal.remove](onAbort);
      this.#waitComplete = true;
      return res;
    }) as Promise<ChildStatus>;
  }

  #status: Promise<ChildStatus>;
  get status() {
    return this.#status;
  }

  async output() {
    if (this.#stdout?.locked) {
      throw new TypeError("Cannot collect output: 'stdout' is locked");
    }
    if (this.#stderr?.locked) {
      throw new TypeError("Cannot collect output: 'stderr' is locked");
    }

    const {
      0: status,
      1: stdout,
      2: stderr,
    } = await SafePromiseAll([
      this.#status,
      collectOutput(this.#stdout),
      collectOutput(this.#stderr),
    ]);

    return {
      success: status.success,
      code: status.code,
      signal: status.signal,
      get stdout() {
        if (stdout == null) {
          throw new TypeError("Cannot get 'stdout': 'stdout' is not piped");
        }
        return stdout;
      },
      get stderr() {
        if (stderr == null) {
          throw new TypeError("Cannot get 'stderr': 'stderr' is not piped");
        }
        return stderr;
      },
    };
  }

  kill(signo: string = "SIGTERM") {
    if (this.#waitComplete) {
      throw new TypeError("Child process has already terminated");
    }
    op_spawn_kill(this.#rid, signo);
  }

  async [SymbolAsyncDispose]() {
    try {
      op_spawn_kill(this.#rid, "SIGTERM");
    } catch {
      // ignore errors from killing the process (such as ESRCH or BadResource)
    }
    await this.#status;
  }

  ref() {
    core.refOpPromise(this.#waitPromise);
    if (this.#stdout) readableStreamForRidUnrefableRef(this.#stdout);
    if (this.#stderr) readableStreamForRidUnrefableRef(this.#stderr);
    if (!this.#waitComplete) {
      op_spawn_child_ref(this.#rid);
    }
  }

  unref() {
    core.unrefOpPromise(this.#waitPromise);
    if (this.#stdout) readableStreamForRidUnrefableUnref(this.#stdout);
    if (this.#stderr) readableStreamForRidUnrefableUnref(this.#stderr);
    if (!this.#waitComplete) {
      op_spawn_child_unref(this.#rid);
    }
  }
}

class ReadableStreamWithCollectors extends ReadableStream {
  constructor(
    underlyingSource?: ConstructorParameters<typeof ReadableStream>[0],
    strategy?: ConstructorParameters<typeof ReadableStream>[1],
  ) {
    super(underlyingSource, strategy);
  }

  async arrayBuffer() {
    const buffer = await readableStreamCollectIntoUint8Array(this);
    return packageData(buffer, "ArrayBuffer", null);
  }

  async bytes() {
    const buffer = await readableStreamCollectIntoUint8Array(this);
    return packageData(buffer, "bytes", null);
  }

  async json() {
    const buffer = await readableStreamCollectIntoUint8Array(this);
    return packageData(buffer, "JSON", null);
  }

  async text() {
    const buffer = await readableStreamCollectIntoUint8Array(this);
    return packageData(buffer, "text", null);
  }
}

function spawnInner(
  command: string | URL,
  {
    args = [],
    cwd = undefined,
    clearEnv = false,
    env = EMPTY_OPTIONS,
    uid = undefined,
    gid = undefined,
    signal = undefined,
    stdin = "null",
    stdout = "piped",
    stderr = "piped",
    windowsRawArguments = false,
  }: SpawnOptions = EMPTY_OPTIONS,
): Promise<CommandOutput> {
  if (stdin === "piped") {
    throw new TypeError(
      "Piped stdin is not supported for this function, use 'Deno.Command().spawn()' instead",
    );
  }
  // Bypass ChildProcess and ReadableStream machinery. Creating streams
  // just to immediately collect all data has significant overhead that
  // causes RSS growth in tight loops. Reading directly from the resource
  // IDs avoids that overhead.
  const child = op_spawn_child(
    {
      cmd: pathFromURL(command),
      args: ArrayPrototypeMap(args, String),
      cwd: cwd === undefined ? undefined : pathFromURL(cwd),
      clearEnv,
      env: ObjectEntries(env),
      uid,
      gid,
      stdin,
      stdout,
      stderr,
      windowsRawArguments,
      extraStdio: [],
      detached: false,
    },
    "Deno.Command().output()",
  ) as ChildResource;

  const stdoutRid = child.stdoutRid;
  const stderrRid = child.stderrRid;

  let onAbort = null;
  if (signal !== undefined) {
    onAbort = () => {
      try {
        op_spawn_kill(child.rid, "SIGTERM");
      } catch {
        // Ignore the error for https://github.com/denoland/deno/issues/27112
      }
    };
    if (signal.aborted) {
      onAbort();
    } else {
      signal[abortSignal.add](onAbort);
    }
  }

  return PromisePrototypeThen(
    SafePromiseAll([
      op_spawn_wait(child.rid) as Promise<ChildStatus>,
      stdoutRid != null ? readAllRid(stdoutRid) : null,
      stderrRid != null ? readAllRid(stderrRid) : null,
    ]),
    ({ 0: status, 1: stdout, 2: stderr }) => {
      if (onAbort !== null) {
        signal?.[abortSignal.remove](onAbort);
      }
      return {
        success: status.success,
        code: status.code,
        signal: status.signal,
        get stdout() {
          if (stdout == null) {
            throw new TypeError("Cannot get 'stdout': 'stdout' is not piped");
          }
          return stdout;
        },
        get stderr() {
          if (stderr == null) {
            throw new TypeError("Cannot get 'stderr': 'stderr' is not piped");
          }
          return stderr;
        },
      };
    },
  ) as Promise<CommandOutput>;
}

function spawnSyncInner(
  command: string | URL,
  {
    args = [],
    cwd = undefined,
    clearEnv = false,
    env = EMPTY_OPTIONS,
    uid = undefined,
    gid = undefined,
    stdin = "null",
    stdout = "piped",
    stderr = "piped",
    windowsRawArguments = false,
    [kInputOption]: input,
    [kTimeoutOption]: timeout,
    [kKillSignalOption]: killSignal,
  }: SpawnOptions = EMPTY_OPTIONS,
): CommandOutput {
  if (stdin === "piped") {
    throw new TypeError(
      "Piped stdin is not supported for this function, use 'Deno.Command().spawn()' instead",
    );
  }
  const spawnArgs: SpawnArgs = {
    cmd: pathFromURL(command),
    args: ArrayPrototypeMap(args, String) as string[],
    cwd: cwd === undefined ? undefined : pathFromURL(cwd),
    clearEnv,
    env: ObjectEntries(env),
    uid,
    gid,
    stdin,
    stdout,
    stderr,
    windowsRawArguments,
    extraStdio: [],
    detached: false,
    input,
  };
  if (timeout != null && timeout > 0) {
    spawnArgs.timeout = timeout;
    if (killSignal != null) {
      spawnArgs.killSignal = killSignal;
    }
  }
  const result = op_spawn_sync(spawnArgs) as SpawnSyncOutput;
  const output = {
    success: result.status.success,
    code: result.status.code,
    signal: result.status.signal,
    get stdout() {
      if (result.stdout == null) {
        throw new TypeError("Cannot get 'stdout': 'stdout' is not piped");
      }
      return result.stdout;
    },
    get stderr() {
      if (result.stderr == null) {
        throw new TypeError("Cannot get 'stderr': 'stderr' is not piped");
      }
      return result.stderr;
    },
  };
  return output as CommandOutput;
}

class Command {
  #command: string | URL;
  #options: SpawnOptions | undefined;

  constructor(command: string | URL, options?: SpawnOptions) {
    this.#command = command;
    this.#options = options;
  }

  output(): Promise<CommandOutput> {
    if (this.#options?.stdin === "piped") {
      throw new TypeError(
        "Piped stdin is not supported for this function, use 'Deno.Command.spawn()' instead",
      );
    }
    return spawnInner(this.#command, this.#options);
  }

  outputSync(): CommandOutput {
    if (this.#options?.stdin === "piped") {
      throw new TypeError(
        "Piped stdin is not supported for this function, use 'Deno.Command.spawn()' instead",
      );
    }
    return spawnSyncInner(this.#command, this.#options);
  }

  spawn() {
    const options = {
      __proto__: null,
      ...(this.#options ?? {}),
      stdout: this.#options?.stdout ?? "inherit",
      stderr: this.#options?.stderr ?? "inherit",
      stdin: this.#options?.stdin ?? "inherit",
    };
    return spawnChild(this.#command, options);
  }
}

function spawn(
  command: string | URL,
  argsOrOptions?: string[] | SpawnOptions,
  maybeOptions?: SpawnOptions,
) {
  if (ArrayIsArray(argsOrOptions)) {
    const options = maybeOptions ?? {};
    if (options.args !== undefined) {
      throw new TypeError(
        "Passing 'args' in options is not allowed when args are passed as a separate argument",
      );
    }
    return new Command(command, { ...options, args: argsOrOptions }).spawn();
  }
  return new Command(command, argsOrOptions).spawn();
}

function spawnAndWait(
  command: string | URL,
  argsOrOptions?: string[] | SpawnOptions,
  maybeOptions?: SpawnOptions,
): Promise<CommandOutput> {
  if (ArrayIsArray(argsOrOptions)) {
    const options = maybeOptions ?? {};
    if (options.args !== undefined) {
      throw new TypeError(
        "Passing 'args' in options is not allowed when args are passed as a separate argument",
      );
    }
    return new Command(command, { ...options, args: argsOrOptions }).output();
  }
  return new Command(command, argsOrOptions).output();
}

function spawnAndWaitSync(
  command: string | URL,
  argsOrOptions?: string[] | SpawnOptions,
  maybeOptions?: SpawnOptions,
): CommandOutput {
  if (ArrayIsArray(argsOrOptions)) {
    const options = maybeOptions ?? {};
    if (options.args !== undefined) {
      throw new TypeError(
        "Passing 'args' in options is not allowed when args are passed as a separate argument",
      );
    }
    return new Command(command, {
      ...options,
      args: argsOrOptions,
    }).outputSync();
  }
  return new Command(command, argsOrOptions).outputSync();
}

export {
  ChildProcess,
  Command,
  kill,
  kInputOption,
  kKillSignalOption,
  kTimeoutOption,
  Process,
  run,
  spawn,
  spawnAndWait,
  spawnAndWaitSync,
};
