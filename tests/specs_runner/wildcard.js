// Copyright 2018-2026 the Deno authors. MIT license.

// Port of upstream tests/util/lib/wildcard.rs (`wildcard_match_detailed`) and
// the `assert_wildcard_match` shortcut of tests/util/lib/assertions.rs.
//
// Pattern syntax:
//   [WILDCARD]            any text (including newlines)
//   [WILDLINE]            any text up to the end of the line
//   [WILDCHAR]            exactly one character
//   [WILDCHARS(n)]        exactly n characters
//   [UNORDERED_START]\n   the following lines, in any order, up to
//   ...\n[UNORDERED_END]\n
//   [# comment]           a whole line that is ignored
//
// Differences: no colors in the failure report, and `[WILDCHARS(n)]` counts
// UTF-16 code units, not bytes.

function annotateWhitespace(text) {
  return text.replaceAll("\t", "\u2192").replaceAll(" ", "\u00B7");
}

// Splits `text` into parts; see `parse_wildcard_pattern_text` upstream.
function parsePattern(text) {
  const parts = [];
  let textStart = 0;
  let i = 0;
  const queueText = () => {
    if (i > textStart) {
      parts.push({ type: "text", text: text.slice(textStart, i) });
    }
  };
  while (i < text.length) {
    let part;
    let len;
    if (text.startsWith("[WILDCARD]", i)) {
      part = { type: "wildcard" };
      len = "[WILDCARD]".length;
    } else if (text.startsWith("[WILDLINE]", i)) {
      part = { type: "wildline" };
      len = "[WILDLINE]".length;
    } else if (text.startsWith("[WILDCHAR]", i)) {
      part = { type: "wildnum", times: 1 };
      len = "[WILDCHAR]".length;
    } else if (text.startsWith("[WILDCHARS(", i)) {
      const m = /^\[WILDCHARS\((\d+)\)\]/.exec(text.slice(i, i + 32));
      if (m) {
        part = { type: "wildnum", times: Number(m[1]) };
        len = m[0].length;
      }
    }
    if (!part && text.startsWith("[UNORDERED_START]\n", i)) {
      const start = i + "[UNORDERED_START]\n".length;
      const end = text.indexOf("\n[UNORDERED_END]\n", start);
      if (end < 0) throw new Error("Could not find [UNORDERED_END]");
      const body = text.slice(start, end);
      part = { type: "unordered", lines: body === "" ? [] : body.split("\n") };
      len = end + "\n[UNORDERED_END]\n".length - i;
    }
    if (part) {
      queueText();
      parts.push(part);
      i += len;
      textStart = i;
    } else {
      i++;
    }
  }
  queueText();
  return parts;
}

function findFirstTextOnLine(search, current) {
  const nl = current.indexOf("\n");
  const endSearchPos = nl < 0 ? current.length : nl;
  const found = current.indexOf(search);
  return found >= 0 && found <= endSearchPos ? found : -1;
}

function findLastTextOnLine(search, current) {
  const nl = current.indexOf("\n");
  const endSearchPos = nl < 0 ? current.length : nl;
  let best = -1;
  let pos = 0;
  for (;;) {
    const found = current.indexOf(search, pos);
    if (found < 0 || found > endSearchPos) break;
    best = found;
    pos = found + 1;
  }
  return best;
}

/** Returns `null` on success, otherwise a description of the mismatch. */
export function wildcardMatchDetailed(pattern, text) {
  let current = text.replaceAll("\r\n", "\n");
  pattern = pattern
    .split("\n")
    .map((l) => l.replace(/\r+$/, ""))
    .filter((l) => !(l.startsWith("[#") && l.endsWith("]")))
    .join("\n");
  const out = [];
  const parts = parsePattern(pattern);
  let wasWildcard = false;
  let wasWildline = false;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (part.type === "wildcard") {
      out.push("<WILDCARD />");
    } else if (part.type === "wildline") {
      out.push("<WILDLINE />");
    } else if (part.type === "wildnum") {
      if (current.length < part.times) {
        out.push(`==== HAD MISSING WILDCHARS(${part.times}) ====`);
        out.push(annotateWhitespace(current));
        return out.join("\n");
      }
      out.push(`<WILDCHARS(${part.times}) />`);
      current = current.slice(part.times);
    } else if (part.type === "text") {
      const search = part.text;
      const isLast = i + 1 === parts.length;
      let index;
      if (isLast && wasWildcard) index = current.lastIndexOf(search);
      else if (wasWildline) {
        index = isLast
          ? findLastTextOnLine(search, current)
          : findFirstTextOnLine(search, current);
      } else index = current.indexOf(search);

      if (index >= 0 && (wasWildcard || wasWildline || index === 0)) {
        out.push(`<FOUND>${annotateWhitespace(search)}</FOUND>`);
        current = current.slice(index + search.length);
      } else if (index >= 0) {
        out.push("==== FOUND SEARCH TEXT IN WRONG POSITION ====");
        out.push(annotateWhitespace(search));
        out.push("==== HAD UNKNOWN PRECEDING TEXT ====");
        out.push(annotateWhitespace(current.slice(0, index)));
        return out.join("\n");
      } else {
        const wild = wasWildcard || wasWildline;
        let maxSearch = 0;
        let maxCurrent = 0;
        for (let n = 0; n < search.length; n++) {
          const found = current.indexOf(search.slice(0, n));
          if (found >= 0 && (wild || found === 0)) {
            maxSearch = n;
            maxCurrent = found;
          } else break;
        }
        if (!wild && maxSearch > 0) {
          out.push(
            `<FOUND>${annotateWhitespace(search.slice(0, maxSearch))}</FOUND>`,
          );
        }
        out.push("==== COULD NOT FIND SEARCH TEXT ====");
        out.push(annotateWhitespace(wild ? search : search.slice(maxSearch)));
        if (wild && maxSearch > 0) {
          out.push(
            `==== MAX FOUND ====\n${annotateWhitespace(
              search.slice(0, maxSearch),
            )}`,
          );
        }
        const next = current.slice(maxCurrent);
        const shown = Array.from(next).slice(0, 40).join("");
        out.push(
          `==== NEXT ACTUAL TEXT ====\n${annotateWhitespace(shown)}${
            next.length > shown.length ? "[TRUNCATED]" : ""
          }`,
        );
        return out.join("\n");
      }
    } else {
      // unordered
      if (wasWildcard || wasWildline) {
        throw new Error("unsupported: [UNORDERED_START] after a wildcard");
      }
      const actual = [];
      for (let n = 0; n < part.lines.length; n++) {
        const nl = current.indexOf("\n");
        if (nl < 0) break;
        actual.push(current.slice(0, nl));
        current = current.slice(nl + 1);
      }
      actual.sort();
      const expected = [...part.lines].sort();
      if (actual.length !== expected.length) {
        out.push("==== HAD WRONG NUMBER OF UNORDERED LINES ====", "# ACTUAL");
        out.push(...actual.map(annotateWhitespace), "# EXPECTED");
        out.push(...expected.map(annotateWhitespace));
        return out.join("\n");
      }
      const bad = expected.find((e) => e.includes("[WILDCARD]"));
      if (bad !== undefined) {
        throw new Error(
          "Cannot use [WILDCARD] inside [UNORDERED_START]. Use [WILDLINE] instead.\n" +
            `  Invalid expected line: ${bad}`,
        );
      }
      for (const line of actual) {
        const at = expected.findIndex(
          (e) => e === line || wildcardMatchDetailed(e, line) === null,
        );
        if (at < 0) {
          out.push("==== UNORDERED LINE DID NOT MATCH ====");
          out.push(`  ACTUAL: ${annotateWhitespace(line)}`);
          for (const e of expected) {
            out.push(`  EXPECTED ANY: ${annotateWhitespace(e)}`);
          }
          return out.join("\n");
        }
        const [found] = expected.splice(at, 1);
        out.push(`<FOUND>${annotateWhitespace(found)}</FOUND>`);
      }
    }
    wasWildcard = part.type === "wildcard";
    wasWildline = part.type === "wildline";
  }
  if (wasWildcard || wasWildline || current === "") return null;
  if (current === "\n") {
    return "<matched everything>\n!!!! PROBLEM: Missing final newline at end of expected output !!!!";
  }
  out.push("==== HAD TEXT AT END OF FILE ====", annotateWhitespace(current));
  return out.join("\n");
}

/** `assert_wildcard_match`: plain equality unless the pattern uses a macro. */
export function wildcardMatch(expected, actual) {
  if (
    !expected.includes("[WILD") &&
    !expected.includes("[UNORDERED_START]") &&
    !expected.includes("[#")
  ) {
    return actual === expected
      ? null
      : `expected:\n${annotateWhitespace(expected)}\nactual:\n${annotateWhitespace(
          actual,
        )}`;
  }
  return wildcardMatchDetailed(expected, actual);
}
