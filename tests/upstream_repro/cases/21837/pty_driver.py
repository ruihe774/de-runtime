import os
import pty
import select
import subprocess
import sys
import termios
import time

# Usage: pty_driver.py <binary> <script> <cache-dir> [first_line_hex] [second_line_hex] [keep_cr]
# keep_cr=1 (default) disables ICRNL so CR survives the cooked read, matching
# the Windows console input in the issue. keep_cr=0 keeps the pty defaults
# (ICRNL on), which turns CR LF into LF LF on Linux.
binary = sys.argv[1]
script = sys.argv[2]
cache = sys.argv[3]
line1 = bytes.fromhex(sys.argv[4]) if len(sys.argv) > 4 else b"\r\n"
line2 = bytes.fromhex(sys.argv[5]) if len(sys.argv) > 5 else b"\r\n"
keep_cr = sys.argv[6] if len(sys.argv) > 6 else "1"

env = os.environ.copy()
env["DE_RUNTIME_DIR"] = cache
env["NO_COLOR"] = "1"

master, slave = pty.openpty()
# Echo is off so the captured output is program output only.
attrs = termios.tcgetattr(slave)
if keep_cr == "1":
    # Deliver CR through the line discipline untouched (no ICRNL) so a cooked
    # read returns the two bytes CR LF, matching the Windows console input the
    # issue describes.
    attrs[0] &= ~termios.ICRNL
attrs[3] &= ~termios.ECHO
termios.tcsetattr(slave, termios.TCSANOW, attrs)

proc = subprocess.Popen(
    [binary, "run", "--no-prompt", script],
    stdin=slave,
    stdout=slave,
    stderr=slave,
    env=env,
    close_fds=True,
)
os.close(slave)

out = b""


def drain(seconds):
    global out
    end = time.time() + seconds
    while time.time() < end:
        ready, _, _ = select.select([master], [], [], 0.05)
        if ready:
            try:
                chunk = os.read(master, 4096)
            except OSError:
                return
            if not chunk:
                return
            out += chunk


# Let the runtime start and enter the first (cooked) readSync.
time.sleep(0.7)
os.write(master, line1)
drain(0.5)
# Second line arrives after setRaw(true).
os.write(master, line2)

timed_out = False
try:
    code = proc.wait(timeout=10)
except subprocess.TimeoutExpired:
    timed_out = True
    proc.kill()
    code = proc.wait()
drain(0.3)
os.close(master)

print(out.decode("utf-8", "backslashreplace"))
print("DRIVER_EXIT", code, "TIMEOUT" if timed_out else "OK")
