// Positive control for issue 37044: a valid source map (mapping "AAAA" maps
// the throw to source line 1) must not panic; the stack is remapped normally.
throw new Error("boom");
//# sourceMappingURL=ok.js.map
