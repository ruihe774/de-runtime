import os, pty, re, select, signal, subprocess, sys, time

BIN = "/mnt/workspace/de-runtime/target/debug/de-runtime"
CASE = os.path.dirname(os.path.abspath(__file__))
ENV = dict(os.environ)
ENV["DE_RUNTIME_DIR"] = os.path.join(CASE, ".cache")
ENV["NO_COLOR"] = "1"

def strip(s):
    return re.sub(r"\x1b\[[0-9;?]*[ -/]*[@-~]", "", s)

def run_once(it):
    master, slave = pty.openpty()
    proc = subprocess.Popen([BIN, "run", "--no-prompt", os.path.join(CASE, "repro.js")],
                            stdin=slave, stdout=slave, stderr=slave,
                            env=ENV, close_fds=True, start_new_session=True)
    os.close(slave)
    out = b""
    sent_first = False
    sent_second = False
    deadline = time.time() + 12
    status = None
    while time.time() < deadline:
        r, _, _ = select.select([master], [], [], 0.05)
        if r:
            try:
                chunk = os.read(master, 65536)
            except OSError:
                chunk = b""
            if chunk:
                out += chunk
        text = strip(out.decode("utf-8", "replace"))
        if not sent_first and "CANCELLED" in text:
            time.sleep(0.3)
            os.write(master, b"FIRST\n")
            sent_first = True
        if sent_first and not sent_second and time.time() > deadline - 10.0:
            os.write(master, b"SECOND\n")
            sent_second = True
        done, st = os.waitpid(proc.pid, os.WNOHANG)
        if done:
            status = st
            break
    try:
        os.killpg(proc.pid, signal.SIGKILL)
    except ProcessLookupError:
        pass
    os.close(master)
    text = strip(out.decode("utf-8", "replace"))
    rc = os.waitstatus_to_exitcode(status) if status is not None else "TIMEOUT"
    m = re.search(r"SECOND_READ=\[([^\]]*)\]", text)
    got = m.group(1) if m else "<none>"
    print(f"iter={it} exit={rc} second_read={got}")
    print("  output:", " | ".join(line for line in text.splitlines() if line.strip()))
    return got

results = [run_once(i) for i in range(1, int(sys.argv[1]) + 1)]
lost = sum(1 for g in results if g == "SECOND")
print("SUMMARY lost_first_line=%d/%d (SECOND_READ=SECOND means FIRST was eaten)" % (lost, len(results)))
