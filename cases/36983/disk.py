import os, sys
p = sys.argv[1]
st = os.stat(p)
print("on-disk st_mtime_ns =", st.st_mtime_ns)
print("on-disk st_mtime    =", repr(st.st_mtime))
# Node's fs.utimes truncates the requested 1700000000.123456789 to microseconds.
print("node utimes would store =", 1700000000123456000)
# What the issue says Deno's utimes stores (millisecond truncation).
print("millisecond-truncated   =", 1700000000123000000)
