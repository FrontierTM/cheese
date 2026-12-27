import type { ParsedSearchQuery, QueryHighlightKind } from "@shared/search";

export interface SearchHighlightSpan {
  start: number;
  end: number;
  kind: QueryHighlightKind | "plain";
}

/**
 * Convert parser highlights + diagnostics into sorted, non-overlapping spans
 * covering the whole input (gaps become `plain`).
 */
export function buildSearchHighlightSpans(
  raw: string,
  parsed: ParsedSearchQuery,
): SearchHighlightSpan[] {
  if (!raw) return [];
  const errorRanges = parsed.diagnostics
    .filter((diagnostic) => diagnostic.kind === "error" || diagnostic.kind === "incomplete")
    .map((diagnostic) => ({
      start: diagnostic.start,
      end: diagnostic.end,
      kind: "error" as const,
    }));
  const ranges = [...parsed.highlights, ...errorRanges]
    .map((range) => ({
      start: Math.max(0, Math.min(raw.length, range.start)),
      end: Math.max(0, Math.min(raw.length, range.end)),
      kind: range.kind as QueryHighlightKind,
    }))
    .filter((range) => range.end > range.start)
    .sort((left, right) => {
      if (left.start !== right.start) return left.start - right.start;
      if (left.kind === "error" && right.kind !== "error") return -1;
      if (right.kind === "error" && left.kind !== "error") return 1;
      return right.end - left.end;
    });

  const spans: SearchHighlightSpan[] = [];
  let cursor = 0;
  for (const range of ranges) {
    if (range.end <= cursor) continue;
    const start = Math.max(range.start, cursor);
    if (start > cursor) spans.push({ start: cursor, end: start, kind: "plain" });
    spans.push({ start, end: range.end, kind: range.kind });
    cursor = range.end;
  }
  if (cursor < raw.length) spans.push({ start: cursor, end: raw.length, kind: "plain" });
  return spans;
}
