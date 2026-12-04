import json, os, sys

root = "/tmp/de-runtime-repro-20261203-c09b8580"
with open(os.path.join(root, "inputs", "batch-028.json"), encoding="utf-8") as f:
    inp = {i["issue"]["number"]: i["issue"] for i in json.load(f)}
with open(os.path.join(root, "results", "batch-028.json"), encoding="utf-8") as f:
    res = json.load(f)

errs = []
nums = [r["number"] for r in res]
if nums != sorted(nums):
    errs.append("results not sorted")
if set(nums) != set(inp):
    errs.append(f"coverage mismatch: results={nums} inputs={sorted(inp)}")
if len(nums) != len(set(nums)):
    errs.append("duplicate numbers")

allowed_v = {"reproduced", "not_reproduced", "inconclusive", "not_applicable"}
allowed_s = {"original", "adapted", "new"}
for r in res:
    n = r["number"]
    src = inp.get(n)
    if not src:
        continue
    if r["url"] != src["url"]:
        errs.append(f"{n}: url changed")
    if r["title"] != src["title"]:
        errs.append(f"{n}: title changed")
    if r["verdict"] not in allowed_v:
        errs.append(f"{n}: bad verdict {r['verdict']}")
    rep = r["reproduction"]
    if rep["source"] not in allowed_s:
        errs.append(f"{n}: bad source {rep['source']}")
    if len(rep["commands"]) != len(rep["exit_codes"]):
        errs.append(f"{n}: command/exit length mismatch")
    if r["verdict"] == "reproduced":
        if not rep["commands"] or not rep["exit_codes"]:
            errs.append(f"{n}: reproduced without commands")
        if not r["observed_behavior"].strip() or not rep["stdout_excerpt"].strip():
            errs.append(f"{n}: reproduced without observed output")
    if not isinstance(r["security"], bool):
        errs.append(f"{n}: security not bool")
    if not os.path.isdir(os.path.join(root, rep["case_dir"])):
        errs.append(f"{n}: missing case_dir {rep['case_dir']}")
    paths = list(rep["files"]) + list(r["artifact_paths"]) + [rep["case_dir"]]
    for p in paths:
        if not os.path.exists(os.path.join(root, p)):
            errs.append(f"{n}: missing referenced path {p}")

print("issues:", len(res), "verdicts:", {v: sum(1 for r in res if r["verdict"] == v) for v in allowed_v})
print("errors:", len(errs))
for e in errs:
    print(" -", e)
sys.exit(1 if errs else 0)
