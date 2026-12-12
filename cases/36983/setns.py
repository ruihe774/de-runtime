import os, sys
p = sys.argv[1]
ns = 1700000000123456789
os.utime(p, ns=(ns, ns))
st = os.stat(p)
print("set/verified on-disk st_mtime_ns =", st.st_mtime_ns)
