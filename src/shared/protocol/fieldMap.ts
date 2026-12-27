import type {
  ByteRange,
  FieldSpan,
  JsonPathSegment,
  PacketFieldMap,
} from "@shared/contracts/models";

/** Canonical key for a JSON path (matches `JsonTreeView`'s `data-json-path`). */
export function jsonPathKey(path: readonly JsonPathSegment[]): string {
  return JSON.stringify(path);
}

/**
 * Formats a decoded field path in SniffCraft's tooltip style:
 * `.field[2].subfield`, `$` for the root object. Non-identifier keys use
 * bracket notation (`["key with spaces"]`).
 */
export function formatJsonPath(path: readonly JsonPathSegment[]): string {
  if (path.length === 0) return "$";
  let result = "";
  for (const segment of path) {
    if (typeof segment === "number") {
      result += `[${segment}]`;
    } else if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(segment)) {
      result += `.${segment}`;
    } else {
      result += `[${JSON.stringify(segment)}]`;
    }
  }
  return result;
}

export type ByteFieldLocation =
  | { kind: "field"; path: JsonPathSegment[]; range: ByteRange }
  | { kind: "packet_id"; range: ByteRange }
  | { kind: "unmapped"; range: null };

export interface FieldMapIndex {
  readonly fieldMap: PacketFieldMap | null;

  /** Exact path span, or the nearest enclosing field span when the path is not mapped. */
  resolvePath(path: readonly JsonPathSegment[]): FieldSpan | null;

  /** Deepest mapped field containing the byte, the packet id header, or unmapped. */
  resolveByte(byteIndex: number): ByteFieldLocation;
}

interface CoverageSegment {
  start: number;
  end: number;
  span: FieldSpan;
}

function isDeeper(candidate: FieldSpan, current: FieldSpan | null): boolean {
  if (!current) return true;
  if (candidate.path.length !== current.path.length) {
    return candidate.path.length > current.path.length;
  }
  const candidateLength = candidate.end - candidate.start;
  const currentLength = current.end - current.start;
  if (candidateLength !== currentLength) return candidateLength < currentLength;
  return candidate.start > current.start;
}

/**
 * Builds a lookup index once per field map: path resolution walks up to the
 * nearest enclosing span, while byte resolution uses a sweep over span
 * boundaries so each byte maps to the deepest field covering it (including
 * length/count prefixes that belong only to a container).
 */
export function buildFieldMapIndex(fieldMap: PacketFieldMap | null): FieldMapIndex {
  const exact = new Map<string, FieldSpan>();
  const spans: FieldSpan[] = [];
  if (fieldMap) {
    for (const span of fieldMap.spans) {
      if (!Number.isFinite(span.start) || !Number.isFinite(span.end)) continue;
      if (span.start < 0 || span.end <= span.start) continue;
      spans.push(span);
      exact.set(jsonPathKey(span.path), span);
    }
  }

  const segments = buildCoverageSegments(spans);

  return {
    fieldMap,
    resolvePath(path) {
      if (!fieldMap) return null;
      if (path.length === 0) return exact.get("[]") ?? null;
      for (let length = path.length; length >= 1; length -= 1) {
        const span = exact.get(jsonPathKey(path.slice(0, length)));
        if (span) return span;
      }
      return null;
    },
    resolveByte(byteIndex) {
      if (!fieldMap || !Number.isFinite(byteIndex) || byteIndex < 0) {
        return { kind: "unmapped", range: null };
      }
      const span = findCoverageSegment(segments, byteIndex);
      if (span) {
        return {
          kind: "field",
          path: span.path,
          range: { start: span.start, end: span.end },
        };
      }
      const header = fieldMap.header;
      if (header && byteIndex >= header.start && byteIndex < header.end) {
        return { kind: "packet_id", range: { start: header.start, end: header.end } };
      }
      return { kind: "unmapped", range: null };
    },
  };
}

function buildCoverageSegments(spans: readonly FieldSpan[]): CoverageSegment[] {
  if (spans.length === 0) return [];

  const events: Array<{ pos: number; span: FieldSpan; start: boolean }> = [];
  for (const span of spans) {
    events.push({ pos: span.start, span, start: true });
    events.push({ pos: span.end, span, start: false });
  }
  events.sort((a, b) => a.pos - b.pos || Number(a.start) - Number(b.start));

  const active: FieldSpan[] = [];
  const segments: CoverageSegment[] = [];
  let cursor = 0;
  while (cursor < events.length) {
    const pos = events[cursor]?.pos ?? 0;
    let next = cursor;
    while (next < events.length && events[next]?.pos === pos) {
      const event = events[next];
      if (event) {
        if (event.start) {
          active.push(event.span);
        } else {
          const index = active.indexOf(event.span);
          if (index >= 0) active.splice(index, 1);
        }
      }
      next += 1;
    }
    const nextPos = events[next]?.pos;
    if (nextPos === undefined || nextPos <= pos) {
      cursor = next;
      continue;
    }

    let best: FieldSpan | null = null;
    for (const span of active) {
      if (isDeeper(span, best)) best = span;
    }
    if (best) {
      const previous = segments[segments.length - 1];
      if (previous && previous.span === best && previous.end === pos) {
        previous.end = nextPos;
      } else {
        segments.push({ start: pos, end: nextPos, span: best });
      }
    }
    cursor = next;
  }
  return segments;
}

function findCoverageSegment(
  segments: readonly CoverageSegment[],
  byteIndex: number,
): FieldSpan | null {
  let low = 0;
  let high = segments.length - 1;
  while (low <= high) {
    const mid = (low + high) >>> 1;
    const segment = segments[mid];
    if (!segment) break;
    if (byteIndex < segment.start) {
      high = mid - 1;
    } else if (byteIndex >= segment.end) {
      low = mid + 1;
    } else {
      return segment.span;
    }
  }
  return null;
}

/** Formats a raw payload offset the same way the Hex viewer labels rows. */
export function formatHexOffset(byteOffset: number): string {
  return `0x${Math.max(0, Math.trunc(byteOffset)).toString(16).padStart(6, "0")}`;
}
