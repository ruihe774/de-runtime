# test_server

HTTP / HTTPS / HTTP2 / WebSocket / gRPC-ish test server used by the `tests/unit`
conformance tests (fetch, serve, tls, websocket, files, ...). Restored from
upstream `tests/util/server` (merge base `d196f635`) with everything this fork
does not need removed. File names match upstream (`servers/mod.rs`,
`servers/hyper_utils.rs`, `servers/ws.rs`, `servers/grpc.rs`, `https.rs`) so
future merges stay easy.

It is a dev-only workspace member, **not** in `default-members`: a plain
`cargo build` does not build it.

## Build / run

```bash
cargo build -p test_server
target/debug/test_server                                    # any cwd works
```

Paths are resolved from the crate location at compile time (`root_path()` in
`main.rs` = repo root), so the cwd does not matter. Fixtures are served from
`tests/testdata`, certificates are read from `tests/testdata/tls/`.

Unlike upstream's `test_util` there is no `http_server()` Rust helper; the
client (e.g. `tests/harness`) spawns the binary itself.

## Readiness protocol (same as upstream)

Every listener prints one line starting with `ready:` on **stdout** once it is
bound, e.g. `ready: 127.0.0.1:4545` or `ready: wss on [127.0.0.1:4243]`. The
server is fully up after `TEST_SERVERS_COUNT` (= **25**, see
`servers/mod.rs`) such lines. Clients read stdout line by line and stop at
that count (upstream `HttpServerStarter` did exactly this with 39).
Errors/panics go to stderr; a panic in any task exits the process with status 1.
Kill the process (SIGTERM/SIGKILL) to stop it.

## Ports

| Port | Kind | Purpose |
| --- | --- | --- |
| 4545 | HTTP (h1+h2c) | main server: serves `tests/testdata/**` with content-type rules (`custom_headers`), plus routes `/echo_server`, `/local_addr`, `/echo_multipart_file`, `/multipart_form_data.txt`, `/multipart_form_bad_content_type`, `/ghost_ws_client` (connects to `localhost:4248`, which the test must serve), `/http_version`, `/large_headers`, `/content_length`, `/echo_accept`, `/search_params`, `/server_error`, `/non_ascii_redirect`, `/dynamic*`, `/etag_script.ts`, `/sleep/<ms>`, `xTypeScriptTypes*`, `/referenceTypes.js`, `/jsx/*`, `/jsx-types/*`, `/skypack/*`, `/run/type_*`, `/v1/extensionless`, ... |
| 4546 | HTTP | redirect (301) every path to `http://localhost:4545<path>` |
| 4547 | HTTP | redirect to `http://localhost:4545/subdir<path>` |
| 4548 | HTTP | redirect to `http://localhost:4546<path>` (double redirect) |
| 4549 | HTTP | redirect to itself (infinite redirects) |
| 4550 | HTTP | absolute redirects (`/?redirect_to=`, `/REDIRECT<url>`, `/a/b/c` + `x-location`), else serves testdata |
| 4551 | HTTP | redirect to 4545 only with `Authorization: Bearer abcdef123456789` |
| 4554 | HTTP | redirect to 4545 only with basic auth `testuser123:testpassabc` |
| 4552 | raw TLS | replies `PASS`/`FAIL` depending on whether a client cert was presented |
| 4557 | raw TLS | replies `PASS` |
| 5545 | HTTPS (h2+h1.1) | same routes as 4545 |
| 5546 | HTTPS h1 only | same routes as 4545 |
| 5547 | HTTPS h2 only | same routes as 4545 |
| 5548 | HTTP h1 only | same routes as 4545 |
| 5549 | HTTP h2 only (prior knowledge) | same routes as 4545 |
| 5552 | HTTPS, client cert required | same routes as 4545 (connection dropped without a client cert) |
| 4242 | WS | echo websocket |
| 4243 | WSS | echo websocket (TLS) |
| 4244 | WS | sends a close frame right after the handshake |
| 4245 | WS | ping server |
| 4264 | TCP | never completes the websocket handshake (hang) |
| 4249 | WSS over HTTP/2 | extended CONNECT websocket echo |
| 4266 | WSS over HTTP/2 | HTTP/2 push-promise DoS regression server |
| 4246 | h2c | gRPC-like server (`hello world` + trailers) |
| 4247 | h2 over TLS | same gRPC-like server |

Ports 4555, 4556, 4558 are *not* served here (used by the tests themselves).

Quick checks:

```bash
curl http://localhost:4545/assets/fixture.json
curl --cacert tests/testdata/tls/RootCA.pem https://localhost:5545/assets/fixture.json
curl --http2-prior-knowledge http://localhost:5549/http_version      # HTTP/2.0
```

## Stripped relative to upstream (and why)

- `npm.rs`, `servers/npm_registry.rs` (public/private npm registries, ports
  4260-4263/4265/4269, security advisories route), `servers/jsr_registry.rs`
  (JSR registry + provenance mock, 4250/4251), `servers/nodejs_org_mirror.rs`
  (4252), `servers/socket_dev.rs` (4268): no npm/JSR/node-gyp support in this
  fork.
- KV mock routes (`/kv_remote_authorize*`, `/kv_blackhole/*`) and the
  `denokv_proto`/`prost` dependencies: no KV.
- `deno upgrade` routes (`/release-latest.txt`, `/canary-*`, `/deno-upgrade/*`,
  `/upgrade/sleep/*`) and `zip`/`bsdiff`/`sha2`/`faster-hex`: no upgrade command.
- LSP routes (`/.well-known/deno-import-intellisense.json`,
  `/x_deno_warning.js`).
- The `hyper_hello` benchmark mode (`test_server <port>`), mTLS-for-npm helper
  (`get_tls_listener_stream_with_required_client_auth`),
  `integration_tests_runner.rs`.
- The whole `tests/util/lib` (`test_util`) crate: `TestContext`/builders, pty,
  lsp, file_test_runner, wildcard matching, parsers, `http_server()` /
  `HttpServerStarter`, ... Only `root_path()`, `tests_path()` and
  `testdata_path()` were folded into `main.rs`.
- Test-only deps `pretty_assertions`, `tempfile`, `reqwest`, `semver`, `tar`,
  `flate2`, `once_cell`, `parking_lot`, `percent-encoding`, `sha2` are gone.

## Gotchas (same as upstream)

- A WebSocket client that disconnects abruptly (no close frame) makes the echo
  handlers panic, which exits the whole server (see the panic hook in
  `main.rs`).
- `/ghost_ws_client` panics the server if nothing listens on `localhost:4248`;
  `websocket_test.ts` starts that listener first.
