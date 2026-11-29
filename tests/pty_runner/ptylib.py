# Copyright 2018-2026 the Deno authors. MIT license.
"""A port of the unix side of upstream's tests/util/lib/pty.rs (the `Pty` driver).

Points to know about when writing pty tests (same as upstream):
 - Consecutive writes cause issues where you might write while a prompt is not
   showing. So when you write, always `expect(...)` on the output first.
 - If a test is flaky, add more `expect(...)`s.
"""
import fcntl
import os
import re
import select
import signal
import struct
import subprocess
import termios
import time

PTY_ROWS_COLS = (500, 800)
TIMEOUT = 30 if os.environ.get("CI") else 15

_ANSI = re.compile(r"\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07")


def strip_ansi_codes(s):
    return _ANSI.sub("", s)


class PtyTimeout(AssertionError):
    pass


class Pty:
    """Runs `program args` with a pseudo-terminal as stdin, stdout and stderr."""

    def __init__(self, program, args, cwd, env):
        master, slave = os.openpty()
        fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", *PTY_ROWS_COLS, 0, 0))
        # Like upstream's setup_pty: disable cooked mode (ICANON) on the terminal.
        attrs = termios.tcgetattr(master)
        attrs[3] &= ~termios.ICANON
        termios.tcsetattr(master, termios.TCSANOW, attrs)
        self.proc = subprocess.Popen(
            [program, *args], cwd=cwd, env=env, stdin=slave, stdout=slave, stderr=slave, close_fds=True
        )
        os.close(slave)
        self.fd = master
        self.read_bytes = b""
        self.last_index = 0  # into the ANSI-stripped text

    # ------------------------------------------------------------ writing

    def write_raw(self, text):
        os.write(self.fd, text.encode())

    def human_delay(self):
        """Pause for a human-like delay to read or react to something."""
        time.sleep(0.25)

    def write_line_raw(self, line):
        """Writes a line without checking that it is echoed."""
        self.write_raw(line + "\n")

    def write_line(self, line):
        """Writes a line and expects each of its lines to be echoed by the pty."""
        self.write_line_raw(line)
        for part in line.splitlines():
            self.expect(part)

    # ------------------------------------------------------------ reading

    def all_output(self):
        return self.read_bytes.decode(errors="replace")

    def _next_text(self):
        return strip_ansi_codes(self.all_output())[self.last_index:]

    def _fill_more_bytes(self):
        ready, _, _ = select.select([self.fd], [], [], 0.02)
        if not ready:
            return
        try:
            chunk = os.read(self.fd, 4096)
        except OSError:  # the child closed the terminal (EIO on linux)
            chunk = b""
        if chunk:
            self.read_bytes += chunk
        else:
            time.sleep(0.02)

    def _read_until_condition(self, condition, timeout=None):
        deadline = time.monotonic() + (timeout or TIMEOUT)
        while time.monotonic() < deadline:
            self._fill_more_bytes()
            if condition():
                return
        raise PtyTimeout(
            "timed out\n------ Start Full Text ------\n%r\n------- End Full Text -------\nNext text: %r"
            % (self.all_output(), self._next_text())
        )

    def _read_until_advancing(self, find):
        """`find(text)` returns the end index of the match in the unread text, or None."""
        result = []

        def condition():
            text = self._next_text()
            end = find(text)
            if end is None:
                return False
            self.last_index += end
            result.append(text[:end])
            return True

        self._read_until_condition(condition)
        return result[0]

    def read_until(self, end_text):
        def find(text):
            i = text.find(end_text)
            return None if i < 0 else i + len(end_text)

        return self._read_until_advancing(find)

    def expect(self, text):
        self.read_until(text)

    def expect_all(self, texts):
        """Consumes up to the end of the last of the texts (found in any order)."""
        def find(text):
            ends = [text.find(t) for t in texts]
            if any(i < 0 for i in ends):
                return None
            return max(i + len(t) for i, t in zip(ends, texts))

        self._read_until_advancing(find)

    def expect_raw_next(self, text):
        """Expects the raw bytes (ANSI codes included) to come next, right after what has been read now."""
        raw = text.encode()
        start = len(self.read_bytes)
        self._read_until_condition(
            lambda: len(self.read_bytes) >= start + len(raw) and self.read_bytes[start:start + len(raw)] == raw
        )

    # ------------------------------------------------------------ exit

    def wait(self, timeout=TIMEOUT):
        """Drains the output until the process exits; returns its exit code."""
        deadline = time.monotonic() + timeout
        while self.proc.poll() is None:
            if time.monotonic() > deadline:
                raise PtyTimeout("the process did not exit; output: %r" % self.all_output())
            self._fill_more_bytes()
        return self.proc.returncode

    def close(self):
        if self.proc.poll() is None:
            self.proc.send_signal(signal.SIGKILL)
        self.proc.wait()
        os.close(self.fd)


def wildcard_to_regex(pattern):
    """The subset of upstream's wildcard syntax the pty tests use."""
    out = ""
    for part in re.split(r"(\[WILDCARD\]|\[WILDLINE\]|\[WILDCHAR\])", pattern):
        out += {"[WILDCARD]": r"(?s:.*)", "[WILDLINE]": r"[^\n]*", "[WILDCHAR]": r"(?s:.)"}.get(part) or re.escape(part)
    return re.compile(r"\A" + out + r"\Z")


def assert_wildcard_match(text, pattern):
    if not wildcard_to_regex(pattern).match(text):
        raise AssertionError("wildcard mismatch\n--- expected ---\n%r\n--- actual ---\n%r" % (pattern, text))
