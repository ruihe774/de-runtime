import sys
n = int(sys.argv[1])
out = sys.argv[2]
terms = "\n  + ".join('"a"' for _ in range(n))
with open(out, "w") as f:
    f.write("// generated: one big string concatenation\nexport const s =\n  " + terms + ";\nconsole.log(s.length);\n")
print(n)
