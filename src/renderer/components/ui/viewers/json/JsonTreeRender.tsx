import type { ReactNode } from "react";
import { escapeJsonFragment, type LeafMatchRef } from "@/renderer/lib/json/jsonTree";

export interface HighlightSegment {
  text: string;
  matched: boolean;
  active: boolean;
  matchIndex: number | null;
}

/**
 * Normalize and sort match refs into non-overlapping plain/matched text slices.
 * Text is kept raw here; callers escape each slice when rendering JSON strings.
 */
export function buildHighlightSegments(
  text: string,
  refs: readonly LeafMatchRef[] | undefined,
  activeMatchIndex: number | null,
): HighlightSegment[] {
  if (!refs || refs.length === 0 || text.length === 0) {
    return [{ text, matched: false, active: false, matchIndex: null }];
  }
  const length = text.length;
  const segments: { ref: LeafMatchRef; start: number; end: number }[] = [];
  for (const ref of refs) {
    if (!Number.isFinite(ref.start) || !Number.isFinite(ref.end)) continue;
    const start = Math.max(0, Math.min(Math.trunc(ref.start), length));
    const end = Math.max(0, Math.min(Math.trunc(ref.end), length));
    if (end <= start) continue;
    segments.push({ ref, start, end });
  }
  if (segments.length === 0) {
    return [{ text, matched: false, active: false, matchIndex: null }];
  }
  segments.sort((a, b) => a.start - b.start || a.end - b.end || a.ref.index - b.ref.index);

  const result: HighlightSegment[] = [];
  let cursor = 0;
  for (const segment of segments) {
    const start = Math.max(segment.start, cursor);
    const end = segment.end;
    if (end <= start) continue;
    if (start > cursor) {
      result.push({
        text: text.slice(cursor, start),
        matched: false,
        active: false,
        matchIndex: null,
      });
    }
    result.push({
      text: text.slice(start, end),
      matched: true,
      active: activeMatchIndex !== null && segment.ref.index === activeMatchIndex,
      matchIndex: segment.ref.index,
    });
    cursor = end;
  }
  if (cursor < length) {
    result.push({ text: text.slice(cursor), matched: false, active: false, matchIndex: null });
  }
  return result;
}

/**
 * Split raw text into plain/matched slices and JSON-escape each slice for
 * quoted display so highlights stay aligned with raw UTF-16 offsets.
 */
export function renderHighlighted(
  text: string,
  refs: readonly LeafMatchRef[] | undefined,
  activeMatchIndex: number | null,
  escapeText: boolean,
): ReactNode {
  const nodes: ReactNode[] = [];
  for (const segment of buildHighlightSegments(text, refs, activeMatchIndex)) {
    const encoded = escapeText ? escapeJsonFragment(segment.text) : segment.text;
    if (!segment.matched) {
      nodes.push(encoded);
      continue;
    }
    if (segment.active) {
      nodes.push(
        <mark
          key={`match-${segment.matchIndex}`}
          className="jt-match jt-match-current"
          data-json-match-index={segment.matchIndex}
        >
          {encoded}
        </mark>,
      );
    } else {
      nodes.push(
        <mark key={`match-${segment.matchIndex}`} className="jt-match">
          {encoded}
        </mark>,
      );
    }
  }
  return nodes;
}

export function renderScalarValue(
  value: unknown,
  refs: readonly LeafMatchRef[] | undefined,
  activeMatchIndex: number | null,
): ReactNode {
  if (typeof value === "string") {
    return (
      <span className="jt-string">"{renderHighlighted(value, refs, activeMatchIndex, true)}"</span>
    );
  }
  if (typeof value === "number") {
    return (
      <span className="jt-number">
        {renderHighlighted(String(value), refs, activeMatchIndex, false)}
      </span>
    );
  }
  if (typeof value === "boolean") {
    return (
      <span className="jt-boolean">
        {renderHighlighted(value ? "true" : "false", refs, activeMatchIndex, false)}
      </span>
    );
  }
  return (
    <span className="jt-null">{renderHighlighted("null", refs, activeMatchIndex, false)}</span>
  );
}

export function renderEntryKey(
  entryKind: "root" | "object" | "array",
  entryKey: string | number | null,
  refs: readonly LeafMatchRef[] | undefined,
  activeMatchIndex: number | null,
): ReactNode {
  const label = entryKey === null ? "" : String(entryKey);
  if (entryKind === "array") {
    return (
      <span className="jt-key">{renderHighlighted(label, refs, activeMatchIndex, false)}</span>
    );
  }
  return <span className="jt-key">"{renderHighlighted(label, refs, activeMatchIndex, true)}"</span>;
}
