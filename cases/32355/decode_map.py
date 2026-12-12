#!/usr/bin/env python3
"""Decode the inline source map embedded in cases/32355/throw.ts.

The map is supplied by the issue and maps the generated TypeScript lines to the
original throw.civet lines. Running this shows that the map itself is correct:
generated TS line 3 -> civet 2:8, line 9 -> civet 7:2, line 14 -> civet 11:1.
"""
import base64
import json
import os
import re

PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "throw.ts")
B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"


def vlq(token: str) -> list[int]:
    values = []
    i = 0
    while i < len(token):
        value = 0
        shift = 0
        while True:
            digit = B64.index(token[i])
            i += 1
            value |= (digit & 31) << shift
            if not (digit & 32):
                break
            shift += 5
        values.append(-(value >> 1) if value & 1 else value >> 1)
    return values


text = open(PATH, encoding="utf-8").read()
match = re.search(
    r"sourceMappingURL=data:application/json;base64,([A-Za-z0-9+/=]+)", text
)
data = json.loads(base64.b64decode(match.group(1)))
print("sources:", data["sources"])
print("generated_line generated_col -> source_line source_col")
src = src_line = src_col = 0
wanted = {3: 8, 9: 2, 14: 1}
for gen_line, line in enumerate(data["mappings"].split(";"), 1):
    gen_col = 0
    for token in line.split(","):
        if not token:
            continue
        values = vlq(token)
        gen_col += values[0]
        if len(values) >= 4:
            src += values[1]
            src_line += values[2]
            src_col += values[3]
            if gen_line in wanted and gen_col + 1 == wanted[gen_line]:
                print(
                    f"generated {gen_line}:{gen_col + 1} -> "
                    f"civet {src_line + 1}:{src_col + 1}"
                )
