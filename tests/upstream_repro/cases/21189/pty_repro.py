"""Drive de-runtime's alert/confirm/prompt on a pty and send a bare CR (Enter).

Scenario "raw": the script itself calls Deno.stdin.setRaw(true), which clears
ICRNL, so the terminal sends CR to the process exactly as the macOS report
describes.
Scenario "icrnl_off": the pty is configured with ICANON+ICRNL off and ECHO on,
which reproduces the reported "^M then wait" display.
Scenario "cooked": default pty line discipline (Linux translates CR->LF).
"""
import os
import select
import shutil
import signal
import struct
import subprocess
import sys
import termios
import time
import fcntl

BIN = "/mnt/workspace/de-runtime/target/debug/de-runtime"
HERE = os.path.dirname(os.path.abspath(__file__))


def run_scenario(name, script, script_bytes, mode="cooked", args=()):
    master, slave = os.openpty()
    fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", 40, 120, 0, 0))
    attrs = termios.tcgetattr(slave)
    if mode == "raw":
        attrs[0] &= ~(termios.BRKINT | termios.ICRNL | termios.INPCK |
                      termios.ISTRIP | termios.IXON)
        attrs[3] &= ~(termios.ECHO | termios.ICANON | termios.IEXTEN)
        attrs[6][termios.VMIN] = 1
        attrs[6][termios.VTIME] = 0
    elif mode == "icrnl_off":
        attrs[0] &= ~termios.ICRNL
        attrs[3] &= ~termios.ICANON
    termios.tcsetattr(slave, termios.TCSANOW, attrs)

    env = dict(os.environ)
    env["DE_RUNTIME_DIR"] = os.path.join(HERE, ".dr_" + name)
    cmd = [BIN, "run", "--no-prompt", *args, script]
    proc = subprocess.Popen(cmd, cwd=HERE, env=env, stdin=slave,
                            stdout=slave, stderr=slave, close_fds=True,
                            start_new_session=True)
    os.close(slave)
    transcript = bytearray()

    def read_until(needle, timeout=5.0):
        end = time.time() + timeout
        while time.time() < end:
            r, _, _ = select.select([master], [], [], 0.1)
            if not r:
                continue
            try:
                data = os.read(master, 4096)
            except OSError:
                return False
            if not data:
                return False
            transcript.extend(data)
            if needle in bytes(transcript):
                return True
        return False

    got_prompt = read_until(b"Continue?") or read_until(b"Hello") or \
        read_until(b"Name?")
    os.write(master, script_bytes)
    # Give the runtime time to either finish or block after the CR.
    time.sleep(1.5)
    rest = bytearray()
    while True:
        r, _, _ = select.select([master], [], [], 0)
        if not r:
            break
        try:
            d = os.read(master, 4096)
        except OSError:
            break
        if not d:
            break
        rest.extend(d)
    transcript.extend(rest)
    before = bytes(transcript)
    state = "still-waiting"
    if b"ANSWER=" in before or b"AFTER_ALERT" in before:
        state = "completed"
    elif proc.poll() is not None:
        state = "exited"
    # Unblock a stuck reader so the process can exit, then terminate.
    if state == "still-waiting":
        os.write(master, b"\n")
        time.sleep(0.4)
        r, _, _ = select.select([master], [], [], 0.2)
        if r:
            try:
                transcript.extend(os.read(master, 4096))
            except OSError:
                pass
    if proc.poll() is None:
        try:
            os.write(master, b"\x03")
        except OSError:
            pass
        time.sleep(0.2)
        if proc.poll() is None:
            proc.terminate()
    try:
        proc.wait(timeout=3)
    except subprocess.TimeoutExpired:
        proc.kill()
        proc.wait()
    try:
        os.close(master)
    except OSError:
        pass
    text = bytes(transcript).decode("utf-8", "backslashreplace")
    print(f"=== scenario {name} (mode={mode}, send={script_bytes!r}) ===")
    print("CMD: " + " ".join(cmd) + "   [on a pty]")
    print("BEFORE_UNBLOCK: " + before.decode("utf-8", "backslashreplace").replace("\r", "<CR>"))
    print("FULL: " + text.replace("\r", "<CR>"))
    print(f"--- prompt_seen={got_prompt} result_after_CR_only={'yes' if state == 'completed' else 'no'} final_state={state} exit={proc.returncode}")
    return state


if __name__ == "__main__":
    run_scenario("confirm_raw", "confirm_raw.js", b"\r", "cooked")
    run_scenario("confirm_plain_cr_cooked", "confirm_plain.js", b"\r", "cooked")
    run_scenario("confirm_plain_cr_icrnl_off", "confirm_plain.js", b"\r", "icrnl_off")
    run_scenario("confirm_raw_cr", "confirm_raw.js", b"\r", "raw")
    run_scenario("alert_raw_cr", "alert_raw.js", b"\r", "raw")
    run_scenario("prompt_raw_cr", "prompt_raw.js", b"\r", "raw")
