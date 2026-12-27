import type { ByteRange } from "@shared/contracts/models";
import { useEffect, useMemo, useRef } from "react";
import { cn } from "@/renderer/lib/ui/cn";

interface StringsCodeViewProps {
  /** Wrapped printable text from `formatStrings` (100 characters per line). */
  text: string;
  /** Byte ranges of search matches in the raw payload (same offsets as the text). */
  matches?: readonly ByteRange[];
  /** Index into `matches` of the current match to emphasize and scroll to. */
  activeMatchIndex?: number | null;
  className?: string;
}

interface Segment {
  /** Column offset inside the wrapped line; used as a stable React key. */
  start: number;
  text: string;
  matchIndex: number | null;
}

/**
 * Printable-strings view with search-match highlighting and auto-scroll.
 * `formatStrings` maps payload bytes 1:1 to characters and then wraps at 100
 * characters per line, so a byte offset maps to a (line, column) position.
 */
export function StringsCodeView({
  text,
  matches = [],
  activeMatchIndex = null,
  className,
}: StringsCodeViewProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);

  const indexedMatches = useMemo(
    () =>
      matches.map((range, index) => ({
        start: Math.max(0, range.start),
        end: Math.max(range.start, range.end),
        index,
      })),
    [matches],
  );

  const lines = useMemo(() => {
    const rawLines = text.split("\n");
    const result: Array<{ key: number; lineNumber: number; segments: Segment[] }> = [];
    let lineStart = 0;
    for (let lineIndex = 0; lineIndex < rawLines.length; lineIndex += 1) {
      const line = rawLines[lineIndex] ?? "";
      const lineEnd = lineStart + line.length;
      const segments: Segment[] = [];
      let cursor = 0;
      for (const match of indexedMatches) {
        if (match.end <= lineStart || match.start >= lineEnd) continue;
        const columnStart = Math.max(0, match.start - lineStart);
        const columnEnd = Math.min(line.length, match.end - lineStart);
        if (columnEnd <= cursor) continue;
        const from = Math.max(cursor, columnStart);
        if (from > cursor) {
          segments.push({ start: cursor, text: line.slice(cursor, from), matchIndex: null });
        }
        segments.push({ start: from, text: line.slice(from, columnEnd), matchIndex: match.index });
        cursor = columnEnd;
      }
      if (cursor < line.length) {
        segments.push({ start: cursor, text: line.slice(cursor), matchIndex: null });
      }
      if (line.length === 0) segments.push({ start: 0, text: "\u00a0", matchIndex: null });
      result.push({ key: lineIndex, lineNumber: lineIndex + 1, segments });
      // The newlines are inserted by the 100-character wrap and do not consume bytes.
      lineStart = lineEnd;
    }
    return result;
  }, [text, indexedMatches]);

  // Scroll the active match (or the first match) into view when it changes.
  useEffect(() => {
    if (indexedMatches.length === 0) return;
    const targetIndex = activeMatchIndex ?? 0;
    const frame = requestAnimationFrame(() => {
      const root = rootRef.current;
      if (!root) return;
      const target =
        root.querySelector<HTMLElement>(`[data-string-match-index="${targetIndex}"]`) ??
        root.querySelector<HTMLElement>("mark[data-string-match]");
      target?.scrollIntoView({ block: "center", inline: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [activeMatchIndex, indexedMatches]);

  return (
    <div
      ref={rootRef}
      className={cn(
        "whitespace-pre-wrap break-words font-mono text-[12px] leading-[1.7] text-[#e8e1d6]",
        className,
      )}
    >
      {lines.map((entry) => (
        <div key={entry.key} data-strings-line={entry.lineNumber}>
          {entry.segments.map((segment) =>
            segment.matchIndex === null ? (
              <span key={`plain-${segment.start}`}>{segment.text}</span>
            ) : (
              <mark
                key={`match-${segment.start}-${segment.matchIndex}`}
                data-string-match=""
                data-string-match-index={
                  segment.matchIndex === activeMatchIndex ? segment.matchIndex : undefined
                }
                className={cn(
                  "rounded-[2px]",
                  segment.matchIndex === activeMatchIndex
                    ? "bg-cheese font-semibold text-[#1b0e03]"
                    : "bg-cheese/25 text-[#ffe0c2]",
                )}
              >
                {segment.text}
              </mark>
            ),
          )}
        </div>
      ))}
    </div>
  );
}
