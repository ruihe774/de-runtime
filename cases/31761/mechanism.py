# Static mechanism check for denoland/deno#31761.
# Rust `normalize_path` computes the trim end on UTF-8 bytes and then slices
# the UTF-16 `encode_wide()` vector with it (vendor/deno_path_util/src/lib.rs).
# This reconstructs a Windows component matching the reported 70/55 panic.
s = "ж" * 16 + "a" * 38 + "."
b = s.encode("utf-8")
end = len(b)
while end > 0 and (b[end - 1] == ord(".") or b[end - 1] == ord(" ")):
    end -= 1
units = len(s.encode("utf-16-le")) // 2
print("component UTF-8 bytes:", len(b))
print("trim end computed from bytes:", end)
print("UTF-16 code units:", units)
assert end > units, "expected the byte index to exceed the wide-vector length"
print(f"Windows branch would evaluate &wide[..{end}] on a {units}-unit Vec<u16>")
print(
    f"-> range end index {end} out of range for slice of length {units}"
    "  (matches the reported panic)",
)
