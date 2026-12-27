import { compileGlobRegex } from "@shared/text/glob";
import { MAX_REGEX_LENGTH, type NumberRange, type StringMatcher } from "./searchTypes";

/* ------------------------------------------------------------------ */
/* Matchers, regex safety, ranges                                       */

/* ------------------------------------------------------------------ */

interface RegexGroupFrame {
  hasQuantifier: boolean;
  hasAlternation: boolean;
  hasRepeatedContent: boolean;
}

function quantifierEnd(source: string, index: number): number {
  const char = source[index];
  if (char === "+" || char === "*" || char === "?") {
    return source[index + 1] === "?" ? index + 2 : index + 1;
  }
  if (char !== "{") return -1;
  const match = /^\{\d+(?:,\d*)?}/.exec(source.slice(index));
  if (!match) return -1;
  let end = index + match[0].length;
  if (source[end] === "?") end += 1;
  return end;
}

/** Conservative guards against catastrophic regular expressions. */
function isRiskyRegex(source: string): boolean {
  const stack: RegexGroupFrame[] = [];
  let escaped = false;
  let inCharacterClass = false;

  for (let index = 0; index < source.length; index += 1) {
    const char = source[index] ?? "";
    if (escaped) {
      escaped = false;
      continue;
    }
    if (char === "\\") {
      escaped = true;
      continue;
    }
    if (inCharacterClass) {
      if (char === "]") inCharacterClass = false;
      continue;
    }
    if (char === "[") {
      inCharacterClass = true;
      continue;
    }

    const frame = stack[stack.length - 1];
    if (char === "(") {
      if (stack.length >= 4) return true;
      stack.push({ hasQuantifier: false, hasAlternation: false, hasRepeatedContent: false });
      // Skip inline group prefixes such as (?:, (?=, (?!, and (?<name>.
      if (source[index + 1] === "?") {
        if (source[index + 2] === "<" && source[index + 3] !== "=" && source[index + 3] !== "!") {
          const close = source.indexOf(">", index + 3);
          if (close !== -1) index = close;
        } else {
          index += 2;
        }
      }
      continue;
    }
    if (char === ")") {
      const closed = stack.pop();
      if (!closed) continue;
      const riskyContent =
        closed.hasQuantifier || closed.hasAlternation || closed.hasRepeatedContent;
      const quantifierAfter = quantifierEnd(source, index + 1);
      const followedByQuantifier = quantifierAfter !== -1;
      if (followedByQuantifier && riskyContent) return true;
      if (followedByQuantifier) index = quantifierAfter - 1;
      const parent = stack[stack.length - 1];
      if (parent) {
        if (riskyContent || followedByQuantifier) parent.hasRepeatedContent = true;
      }
      continue;
    }
    if (!frame) continue;
    if (char === "|") {
      frame.hasAlternation = true;
      continue;
    }
    const quantifierAfter = quantifierEnd(source, index);
    if (quantifierAfter !== -1) {
      frame.hasQuantifier = true;
      index = quantifierAfter - 1;
    }
  }
  return stack.length > 4;
}

export function compileSearchRegex(
  source: string,
  rawFlags = "",
): { ok: true; regex: RegExp; flags: string } | { ok: false; message: string } {
  if (source.length === 0) return { ok: false, message: "Regex cannot be empty." };
  if (source.length > MAX_REGEX_LENGTH) {
    return {
      ok: false,
      message: `Regex is too long (maximum ${MAX_REGEX_LENGTH} characters).`,
    };
  }
  let multiline = false;
  let dotAll = false;
  let caseSensitive = false;
  for (const flag of rawFlags) {
    if (flag === "i") continue; // case-insensitive is the default
    if (flag === "m") {
      multiline = true;
      continue;
    }
    if (flag === "s") {
      dotAll = true;
      continue;
    }
    if (flag === "c") {
      caseSensitive = true;
      continue;
    }
    return { ok: false, message: `Unsupported regex flag “${flag}”. Use i, m, s, or c.` };
  }
  if (isRiskyRegex(source)) {
    return {
      ok: false,
      message:
        "Regex is too complex (quantified groups with alternation or nested quantifiers are not allowed).",
    };
  }
  const flags = `${caseSensitive ? "" : "i"}${multiline ? "m" : ""}${dotAll ? "s" : ""}`;
  try {
    return { ok: true, regex: new RegExp(source, flags), flags };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? `Invalid regex: ${error.message}` : "Invalid regex.",
    };
  }
}

export function literalMatcher(value: string): StringMatcher {
  return { type: "literal", value, lower: value.toLowerCase() };
}

export function regexMatcher(regex: RegExp, source: string, flags: string): StringMatcher {
  return { type: "regex", regex, source, flags };
}

export function compileGlob(
  pattern: string,
): { ok: true; regex: RegExp } | { ok: false; message: string } {
  if (pattern.length > 200) {
    return { ok: false, message: "Wildcard pattern is too long (maximum 200 characters)." };
  }
  const regex = compileGlobRegex(pattern);
  if (!regex) return { ok: false, message: "Invalid wildcard pattern." };
  return { ok: true, regex };
}

/** Substring/glob/regex test for text-like haystacks. */
export function testStringMatcher(
  matcher: StringMatcher,
  candidate: string,
  lowerCandidate?: string,
): boolean {
  switch (matcher.type) {
    case "literal": {
      if (matcher.lower.length === 0) return true;
      return (lowerCandidate ?? candidate.toLowerCase()).includes(matcher.lower);
    }
    case "glob": {
      matcher.regex.lastIndex = 0;
      return matcher.regex.test(candidate);
    }
    case "regex": {
      matcher.regex.lastIndex = 0;
      return matcher.regex.test(candidate);
    }
  }
}

/** Exact (whole-value) match used by packet: and version:. */
export function testExactMatcher(matcher: StringMatcher, candidate: string): boolean {
  switch (matcher.type) {
    case "literal":
      return candidate.toLowerCase() === matcher.lower;
    case "glob":
    case "regex": {
      matcher.regex.lastIndex = 0;
      return matcher.regex.test(candidate);
    }
  }
}

export function rangeContains(ranges: readonly NumberRange[], value: number): boolean {
  return ranges.some((range) => value >= range.min && value <= range.max);
}
