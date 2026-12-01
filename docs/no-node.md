> Record of removing Node compatibility from `runtime`. It was first done as a spike; the removal is complete and part of the tree. Counts are from the time of the removal. Useful when merging upstream changes that touch `deno_node`.

# Removing deno_node from `runtime`

Done in two stages: first the Rust extensions/generics/bootstrap and timers, then the node worker type, thread ops and node-only internals.
After removal, a hello-world script, a Web/`Deno.*` surface script and a smoke test (timers, AbortSignal.timeout, Deno.serve + WebSocket upgrade, Deno.Command piped stdio, HMAC CryptoKey + structuredClone, listen) match the with-node output except for the lost globals below. Workers were verified too.

## Removed
Rust
- `deno_node` + `deno_node_crypto` deps/inits (worker.rs, web_worker.rs, snapshot.rs, snapshot_info.rs, shared.rs `deps`, lib.rs re-export); `deno_resolver` + `node_resolver` deps from runtime/Cargo.toml.
- Generics `<TInNpmPackageChecker, TNpmPackageFolderResolver, TExtNodeSys>` on WorkerServiceOptions / WebWorkerServiceOptions / MainWorker / WebWorker / UnconfiguredRuntime / common_extensions; `node_services`, `npm_process_state_provider` fields (deno_process now gets `None` -> its Empty provider).
- `BootstrapOptions`: has_node_modules_dir, argv0, node_debug, node_cluster_*, node_ipc_init (+ matching V8 tuple slots; JS indices renumbered).
- `ChildPipeFd` op-state, `LoaderHookRegistry` check in import-attribute validator, `PackageJsonThreadLocalCache::clear`, snapshot `VM_CONTEXT_INDEX` context (`with_runtime_cb`), `NODE_VERSION` substitution + `node:` transpile hack in transpile.rs.
- `dispatch_process_exit_event` / `dispatch_process_beforeexit_event` (MainWorker + JS).
- `WorkerThreadType::Node`, `WorkerMetadata`, resource limits, OOM handling, node exit-code/"Cannot find module" shims in web_worker.rs; worker_host.rs: thread registry + ops `op_node_worker_thread_*`, `op_host_get_worker_cpu_usage`, `op_current_thread_cpu_usage` and the per-OS thread-CPU code, node lock-client-id handling. Stack size constant inlined (4 MB).
JS
- 98_global_scope_shared.js: lazy loaders for node:process/buffer/timers; `ext:deno_node/02_register_cloneable.js`; kKeyObject now minted locally (`internals.kKeyObject = Symbol(...)`, needed by ext/crypto `Crypto.registerSymbols`).
- 99_main.js: all nodeBootstrap code (main + worker), `op_node_has_child_ipc_pipe`, node unhandled-rejection hooks, captureHexMethods, node worker special-casing; `bootstrapWorkerRuntime` signature now `(opts, name, internalName)`.
- 90_deno_ns.js lazy internals for process IPC; 11_workers.js node:worker_threads warning.

## Numbers
- Diff of the removal: 14 files, +55 / -1204.
- Gone from the tree (no longer compiled at the time of the removal): ext/node (40.3k Rust + 132.9k JS/TS), ext/node_crypto (12.3k), libs/node_resolver (6.8k), libs/resolver (22.1k) ≈ 215k LOC.
- Crates in the runtime's normal dependency tree: 584 -> 508 (-76). Debug binary 872 MB -> 705 MB.

## Globals / APIs lost
`process`, `Buffer`, `setImmediate`, `clearImmediate`, `global`; all `node:*` imports/require; `Worker` `{type:"node"}`/worker_threads; process IPC (`Deno.Command` `ipc` option compiled in ext/process but nothing consumed it). Not provided as shims. Everything in `Deno.*` kept (109 keys, same as before). setTimeout/setInterval/clear* are now web timers (ids are numbers, not Timeout objects; `.unref()` objects gone, use `Deno.unrefTimer`).

## Entanglement / surprises (at the time)
- Only real hard deps from other ext crates: ext/crypto needs `internals.kKeyObject` (was defined in ext/node constants.ts) — fixed with a 1-line shim. Nothing else in deno_process/os/fs/io/net/http/websocket/fetch/web imports deno_node; they only have comments, optional hooks (ext/http 02_websocket.ts node-socket branch, fetch/websocket inspector hooks), and ext/process `needsNpmProcessState` / `kExtraStdio` (inert w/o node). The ext crates were not edited at the time of the removal.
- ext/napi depended on deno_node; it is no longer in the tree.
- The `internals.uint8ArrayToHex` capture was node-buffer only.
- Previously `Deno.refTimer/unrefTimer` used web timers while global setTimeout used node timers (mismatched ids); now consistent.
- At the time of the removal `cli/`, `cli/lib` and `cli/rt` were not touched and did not compile (they passed node_services, oom_triggered, node_ipc_init etc.). `cli/` has since been rewritten for this runtime; `cli/lib` and `cli/rt` are gone.
