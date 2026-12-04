import os, pty, re, select, signal, subprocess, sys, time
BIN="/mnt/workspace/de-runtime/target/debug/de-runtime"
CASE=os.path.dirname(os.path.abspath(__file__))
def strip(s): return re.sub(r"\x1b\[[0-9;?]*[ -/]*[@-~]","",s)
def run_once(it):
    env=dict(os.environ); env["DE_RUNTIME_DIR"]=os.path.join(CASE,".cache"); env["NO_COLOR"]="1"
    master,slave=pty.openpty()
    p=subprocess.Popen([BIN,"run","--no-prompt",os.path.join(CASE,"control.js")],stdin=slave,stdout=slave,stderr=slave,env=env,close_fds=True,start_new_session=True)
    os.close(slave); out=b""; sent=False; deadline=time.time()+10; status=None
    while time.time()<deadline and not sent:
        r,_,_=select.select([master],[],[],0.05)
        if r:
            try: chunk=os.read(master,65536)
            except OSError: chunk=b""
            out+=chunk
        if "READY" in strip(out.decode("utf-8","replace")):
            time.sleep(0.3); os.write(master,b"FIRST\n"); sent=True
    while time.time()<deadline:
        r,_,_=select.select([master],[],[],0.05)
        if r:
            try: chunk=os.read(master,65536)
            except OSError: chunk=b""
            out+=chunk
        d,st=os.waitpid(p.pid,os.WNOHANG)
        if d: status=st; break
    try: os.killpg(p.pid,signal.SIGKILL)
    except ProcessLookupError: pass
    os.close(master)
    text=strip(out.decode("utf-8","replace"))
    m=re.search(r"FIRST_READ=\[([^\]]*)\]",text)
    got=m.group(1) if m else "<none>"
    rc=os.waitstatus_to_exitcode(status) if status is not None else "TIMEOUT"
    print(f"iter={it} exit={rc} first_read={got}")
    print("  output:"," | ".join(l for l in text.splitlines() if l.strip()))
    return got
res=[run_once(i) for i in range(1,4)]
print("SUMMARY control_first_line_delivered=%d/%d"%(sum(1 for g in res if g=="FIRST"),len(res)))
