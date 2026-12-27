import {
  type ParsedSearchQuery,
  parseSearchQuery,
  primaryDiagnostic,
  type QueryDiagnostic,
} from "@shared/search";

export interface EditorQueryState {
  trimmed: string;
  parsed: ParsedSearchQuery;
  diagnostic: QueryDiagnostic | undefined;
  blocked: boolean;
  valid: boolean;
}

/** Parse a draft query and decide whether it is ready for preview/save. */
export function analyzeEditorQuery(query: string): EditorQueryState {
  const trimmed = query.trim();
  const parsed = parseSearchQuery(query);
  const diagnostic = primaryDiagnostic(parsed);
  const blocked = parsed.diagnostics.some(
    (entry) => entry.kind === "error" || entry.kind === "incomplete",
  );
  const valid = trimmed.length > 0 && !blocked && parsed.active && parsed.ast !== null;
  return { trimmed, parsed, diagnostic, blocked, valid };
}
