# Static evidence for denoland/deno#27297 on this tree.
# The fetch extension's JS imports ext:deno_net/02_tls.js while the extension's
# declared deps and README dependency list omit deno_net.
import sys

root = sys.argv[1]
print("== ext/fetch/22_http_client.ts imports ==")
for i, line in enumerate(
    open(root + "/ext/fetch/22_http_client.ts", encoding="utf-8"), 1
):
    if "deno_net" in line:
        print(f"22_http_client.ts:{i}: {line.strip()}")

print("== ext/fetch/lib.rs extension! deps ==")
lines = open(root + "/ext/fetch/lib.rs", encoding="utf-8").read().splitlines()
for i, line in enumerate(lines):
    if "deno_core::extension!(deno_fetch" in line:
        for j in range(i, min(i + 6, len(lines))):
            print(f"lib.rs:{j + 1}: {lines[j].strip()}")

print("== ext/fetch/README.md Dependencies section ==")
in_deps = False
for i, line in enumerate(
    open(root + "/ext/fetch/README.md", encoding="utf-8"), 1
):
    if line.strip() == "## Dependencies":
        in_deps = True
    elif in_deps and line.startswith("## "):
        break
    elif in_deps and line.strip().startswith("-"):
        print(f"README.md:{i}: {line.strip()}")

print()
print("import present but deno_net not declared in deps/README: latent embedder link error")
