import escapeStringRegexp from "escape-string-regexp";

/** Compile a `*`/`?` wildcard pattern into an anchored, case-insensitive regex. */
export function compileGlobRegex(pattern: string): RegExp | null {
  try {
    const source = escapeStringRegexp(pattern).replace(/\\\*/g, ".*").replace(/\\\?/g, ".");

    return new RegExp(`^${source}$`, "i");
  } catch {
    return null;
  }
}
