import escapeStringRegexp from "escape-string-regexp";

/** Compile a `*`/`?` wildcard pattern into an anchored, multiline-safe regex. */
export function compileGlobRegex(pattern: string, caseSensitive = false): RegExp | null {
  try {
    const source = escapeStringRegexp(pattern).replace(/\\\*/g, ".*").replace(/\\\?/g, ".");

    return new RegExp(`^${source}$`, caseSensitive ? "s" : "is");
  } catch {
    return null;
  }
}
