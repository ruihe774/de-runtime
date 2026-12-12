import importlib.util, os, shutil, subprocess, sys, time

CASE = os.path.dirname(os.path.abspath(__file__))
BIN = "/mnt/workspace/de-runtime/target/debug/de-runtime"

def load_server():
    spec = importlib.util.spec_from_file_location("case_server", os.path.join(CASE, "server.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod

def run(script):
    srv = load_server().Server()
    cache = os.path.join(CASE, ".cache")
    shutil.rmtree(cache, ignore_errors=True)
    env = dict(os.environ)
    env["BASE_URL"] = f"http://127.0.0.1:{srv.port}"
    env["DE_RUNTIME_DIR"] = cache
    env["NO_COLOR"] = "1"
    cmd = [BIN, "run", "--no-prompt", f"--allow-net=127.0.0.1", "--allow-env=BASE_URL", os.path.join(CASE, script)]
    t0 = time.time()
    try:
        p = subprocess.run(cmd, cwd=CASE, env=env, capture_output=True, text=True, timeout=20)
        rc, out, err = p.returncode, p.stdout, p.stderr
    except subprocess.TimeoutExpired as e:
        rc = "TIMEOUT"
        out = (e.stdout or b"").decode() if isinstance(e.stdout, bytes) else (e.stdout or "")
        err = (e.stderr or b"").decode() if isinstance(e.stderr, bytes) else (e.stderr or "")
    elapsed = time.time() - t0
    srv.close()
    print(f"===== {script} exit={rc} elapsed={elapsed:.2f}s base_url={env['BASE_URL']}")
    print("--- stdout ---"); print(out.strip())
    print("--- stderr ---"); print(err.strip())
    print("--- server events ---")
    for ev in srv.events:
        print(ev)
    print()

if __name__ == "__main__":
    for script in sys.argv[1:]:
        run(script)
