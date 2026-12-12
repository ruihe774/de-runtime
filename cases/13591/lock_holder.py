import fcntl
import sys
import time

path = sys.argv[1]
hold_seconds = float(sys.argv[2])

f = open(path, "w")
fcntl.flock(f, fcntl.LOCK_EX)
print("holder: exclusive flock acquired", flush=True)
time.sleep(hold_seconds)
print("holder: releasing", flush=True)
fcntl.flock(f, fcntl.LOCK_UN)
f.close()
