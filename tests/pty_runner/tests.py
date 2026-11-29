# Copyright 2018-2026 the Deno authors. MIT license.
"""PTY tests ported from upstream's tests/integration/run_tests.rs (`.with_pty(...)` tests).

Each function is named like its upstream test and keeps its `expect`/`write` sequence; `Deno`'s
`TestContext::default().new_command().args_vec([...])` becomes the `@pty_test(args, env=...)`
decorator (cwd is tests/testdata, like `TestContext::default()`). Upstream tests that use the
`repl` or Node APIs (`process`, `node:readline`), npm/jsr, or the Windows-only ones are not
ported: see README.md.
"""
from ptylib import assert_wildcard_match

TESTS = []


def pty_test(args, env=None):
    def register(fn):
        TESTS.append((fn.__name__, args, env or {}, fn))
        return fn

    return register


def prompt(kind, target=None, by="Deno.permissions.request()", trace=True):
    """The text of a permission prompt (up to its question)."""
    what = f' to "{target}"' if target is not None else ""
    return (
        f"┏ ⚠️  Deno requests {kind} access{what}.\r\n"
        + (f"┠─ Requested by `{by}` API.\r\n" if by else "")
        + "┠─ To see a stack trace for this prompt, set the DENO_TRACE_PERMISSIONS environmental variable.\r\n"
        + f"┠─ Learn more at: https://docs.deno.com/go/--allow-{kind}\r\n"
        + f"┠─ Run again with --allow-{kind} to bypass this prompt.\r\n"
        + f"┗ Allow? [y/n/A] (y = yes, allow; n = no, deny; A = allow all {kind} permissions)"
    )


def answer(console, text):
    console.human_delay()
    console.write_line_raw(text)


# ------------------------------------------------------------------ Deno.permissions.request()


@pty_test(["run", "--quiet", "run/090_run_permissions_request.ts"])
def _090_run_permissions_request(console):
    console.expect(prompt("run", "ls"))
    answer(console, "y")
    console.expect('Granted run access to "ls".')
    console.expect(prompt("run", "cat"))
    answer(console, "n")
    console.expect('Denied run access to "cat".')
    console.expect("granted")
    console.expect("denied")


@pty_test(["run", "--quiet", "run/090_run_permissions_request_sync.ts"])
def _090_run_permissions_request_sync(console):
    _090_run_permissions_request(console)


@pty_test(["run", "--quiet", "run/permissions_prompt_allow_all.ts"])
def permissions_prompt_allow_all(console):
    for kind in ["run", "read", "write", "net", "env"]:
        console.expect(prompt(kind, "foo" if kind == "net" else "FOO"))  # hosts are lowercased
        answer(console, "A")
        console.expect(f"Granted all {kind} access.")
    console.expect(prompt("sys", "loadavg"))
    answer(console, "A")
    console.expect("Granted all sys access.")
    console.expect(prompt("ffi", "FOO"))
    answer(console, "A")
    console.expect("Granted all ffi access.")


@pty_test(["run", "--quiet", "run/permissions_prompt_allow_all_2.ts"])
def permissions_prompt_allow_all_2(console):
    # "env" permissions
    console.expect(prompt("env", "FOO", by=None))
    answer(console, "A")
    console.expect("Granted all env access.")

    # "sys" permissions
    console.expect(prompt("sys", "loadavg", by="Deno.loadavg()"))
    answer(console, "A")
    console.expect("Granted all sys access.")

    # "read" permissions
    text = console.read_until(
        "Allow? [y/n/A] (y = yes, allow; n = no, deny; A = allow all read permissions)"
    )
    assert_wildcard_match(
        text,
        "\r\n"
        + prompt("read", '[WILDCARD]tests[WILDCHAR]testdata', by="Deno.lstatSync()"),
    )
    answer(console, "A")
    console.expect("Granted all read access.")


@pty_test(["run", "--quiet", "run/permissions_prompt_allow_all.ts"])
def permissions_prompt_allow_all_lowercase_a(console):
    console.expect(prompt("run", "FOO"))
    answer(console, "a")
    console.expect("Unrecognized option.")


# Regression test for https://github.com/denoland/deno/issues/34399
# When stdin has been put into raw mode by user code, the prompt's line-buffered `read_line`
# would hang because Enter delivers `\r` and ECHO is off. Verify we bail out with a clear
# message and deny the permission instead.
@pty_test(["run", "--quiet", "run/permissions_prompt_raw_stdin.ts"])
def permissions_prompt_raw_stdin(console):
    console.expect("stdin is in raw mode")
    console.expect("Run again with --allow-env")
    console.expect("STATUS: denied")


@pty_test(["run", "--quiet", "run/permission_request_long.ts"])
def permission_request_long(console):
    console.expect(
        "was larger than the configured maximum length (10240 bytes): denying request.\r\n"
        "❌ WARNING: This may indicate that code is trying to bypass or hide permission check requests.\r\n"
        "❌ Run again with --allow-read to bypass this check if this is really what you want to do.\r\n"
    )


@pty_test(["run", "--quiet", "run/permissions_cache.ts"])
def permissions_cache(console):
    console.expect("prompt\r\n" + prompt("read", "foo"))
    answer(console, "y")
    console.expect('Granted read access to "foo".')
    console.expect("granted")
    console.expect("prompt")


@pty_test(["run", "--quiet", "run/permissions_trace.ts"], env={"DENO_TRACE_PERMISSIONS": "1"})
def permissions_trace(console):
    text = console.read_until(
        "Allow? [y/n/A] (y = yes, allow; n = no, deny; A = allow all sys permissions)"
    )
    assert_wildcard_match(
        text,
        '┏ ⚠️  Deno requests sys access to "hostname".\r\n'
        "┠─ Requested by `Deno.hostname()` API.\r\n"
        "┃  ├─ Object.hostname (ext:deno_os/30_os.js:[WILDLINE]:[WILDLINE])\r\n"
        "┃  ├─ foo (file://[WILDCARD]/run/permissions_trace.ts:2:8)\r\n"
        "┃  ├─ bar (file://[WILDCARD]/run/permissions_trace.ts:6:3)\r\n"
        "┃  └─ file://[WILDCARD]/run/permissions_trace.ts:9:1\r\n"
        "┠─ Learn more at: https://docs.deno.com/go/--allow-sys\r\n"
        "┠─ Run again with --allow-sys to bypass this prompt.\r\n"
        "┗ Allow? [y/n/A] (y = yes, allow; n = no, deny; A = allow all sys permissions)",
    )
    answer(console, "y")
    console.expect('Granted sys access to "hostname".')


@pty_test(["run", "--quiet", "run/061_permissions_request.ts"])
def _061_permissions_request(console):
    console.expect(prompt("read", "foo"))
    answer(console, "y")
    console.expect(prompt("read", "bar"))
    answer(console, "n")
    console.expect("granted")
    console.expect("prompt")
    console.expect("denied")


@pty_test(["run", "--quiet", "run/061_permissions_request_sync.ts"])
def _061_permissions_request_sync(console):
    _061_permissions_request(console)


@pty_test(["run", "--quiet", "run/062_permissions_request_global.ts"])
def _062_permissions_request_global(console):
    console.expect(prompt("read"))
    answer(console, "y\n")
    for _ in range(3):
        console.expect('PermissionStatus { state: "granted", onchange: null }')


@pty_test(["run", "--quiet", "run/062_permissions_request_global_sync.ts"])
def _062_permissions_request_global_sync(console):
    console.expect(prompt("read"))
    answer(console, "y")
    for _ in range(3):
        console.expect('PermissionStatus { state: "granted", onchange: null }')


@pty_test(["run", "--quiet", "--no-prompt", "run/permission_request_no_prompt.ts"], env={"NO_COLOR": "1"})
def permission_request_with_no_prompt(console):
    console.expect('PermissionStatus { state: "denied", onchange: null }')


@pty_test(["run", "run/issue9750.js"])
def issue9750(console):
    console.expect("Enter 'yy':")
    console.write_line_raw("yy")
    console.expect(prompt("env"))
    answer(console, "n")
    console.expect("Denied env access.")
    console.expect(prompt("env", "SECRET", by=None))
    answer(console, "n")
    console.expect_all(
        [
            'Denied env access to "SECRET".',
            'NotCapable: Requires env access to "SECRET", run again with the --allow-env flag',
        ]
    )


# ------------------------------------------------------------------ prompt(), confirm(), alert(), stdin


@pty_test(["run", "--quiet", "run/prompt_esc_cancel.ts"])
def prompt_esc_cancel_pty(console):
    console.expect("Cancel me default")
    console.write_raw("\x1b")  # Esc
    console.expect("answer=null")
    console.expect("after prompt")


@pty_test([
    "eval",
    """try {
          const answer = prompt();
          console.log(answer === null ? "answer=null" : answer);
          console.log("asdf");
        } catch (error) {
          console.error(error);
          Deno.exit(1);
        }""",
])
def prompt_esc_cancel_eval_pty(console):
    console.expect("Prompt")
    console.write_raw("\x1b")  # Esc
    console.expect("answer=null")
    console.expect("asdf")


@pty_test(["run", "--quiet", "run/066_prompt.ts"])
def _066_prompt(console):
    console.expect("What is your name? Jane Doe")
    console.write_line_raw("")
    console.expect("Your name is Jane Doe.")

    console.expect("Prompt ")
    console.write_line_raw("foo")
    console.expect("Your input is foo.")
    console.expect("Question 0 [y/N] ")
    console.write_line_raw("Y")
    console.expect("Your answer is true")
    console.expect("Question 1 [y/N] ")
    console.write_line_raw("N")
    console.expect("Your answer is false")
    console.expect("Question 2 [y/N] ")
    console.write_line_raw("yes")
    console.expect("Your answer is false")
    console.expect("Confirm [y/N] ")
    console.write_line("")
    console.expect("Your answer is false")
    console.expect("What is Windows EOL? ")
    console.write_line("windows")
    console.expect('Your answer is "windows"')
    console.expect("Type some unicode: ")
    console.write_line_raw("Hello! ążć 🦕")
    console.expect('Your unicode answer is "Hello! ążć 🦕"')
    # ą = 0xC4 0x85, ż = 0xC5 0xBC, ć = 0xC4 0x87, 🦕 = 0xF0 0x9F 0xA6 0x95
    console.expect("bytes=72,101,108,108,111,33,32,196,133,197,188,196,135,32,240,159,166,149")
    console.expect("Hi [Enter] ")
    console.write_line("")
    console.expect("Alert [Enter] ")
    console.write_line("")
    console.expect("The end of test")


@pty_test(["run", "--quiet", "run/stdin_readable_cancel.ts"])
def stdin_readable_cancel_with_pty(console):
    console.expect("CANCELLED")
    console.expect("DONE")
