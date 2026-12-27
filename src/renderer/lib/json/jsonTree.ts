import type { JsonMatch, JsonPathSegment } from "@shared/contracts/models";

export type JsonTextParseResult = { ok: true; value: unknown } | { ok: false; message: string };

export function parseJsonText(text: string): JsonTextParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : "The JSON could not be parsed.",
    };
  }
  return { ok: true, value: parsed };
}

export const JSON_TREE_PAGE_SIZE = 100;

/**
 * Expansion and pagination state lives outside React so that toggling one node
 * only re-renders that node (via per-node `useSyncExternalStore` snapshots).
 */
export class TreeExpansionStore {
  private readonly collapsed = new Set<string>();
  private readonly expanded = new Set<string>();
  private readonly visibleCounts = new Map<string, number>();
  private readonly directForcedOpen = new Set<string>();
  private readonly directRequiredCounts = new Map<string, number>();
  private readonly listeners = new Set<() => void>();

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  isExpanded(pathKey: string, defaultExpanded: boolean): boolean {
    if (this.directForcedOpen.has(pathKey)) return true;
    if (this.collapsed.has(pathKey)) return false;
    if (this.expanded.has(pathKey)) return true;
    return defaultExpanded;
  }

  /** Temporarily reveals a linked field's ancestors without touching user state. */
  setDirectReveal(forcedOpen: ReadonlySet<string>, requiredCounts: ReadonlyMap<string, number>) {
    if (
      forcedOpen.size === this.directForcedOpen.size &&
      requiredCounts.size === this.directRequiredCounts.size &&
      [...forcedOpen].every((key) => this.directForcedOpen.has(key)) &&
      [...requiredCounts].every(([key, count]) => this.directRequiredCounts.get(key) === count)
    ) {
      return;
    }
    this.directForcedOpen.clear();
    this.directRequiredCounts.clear();
    for (const key of forcedOpen) this.directForcedOpen.add(key);
    for (const [key, count] of requiredCounts) this.directRequiredCounts.set(key, count);
    this.emit();
  }

  toggle(pathKey: string, defaultExpanded: boolean): void {
    if (defaultExpanded) {
      if (this.collapsed.has(pathKey)) this.collapsed.delete(pathKey);
      else this.collapsed.add(pathKey);
      this.expanded.delete(pathKey);
    } else {
      if (this.expanded.has(pathKey)) this.expanded.delete(pathKey);
      else this.expanded.add(pathKey);
      this.collapsed.delete(pathKey);
    }
    this.emit();
  }

  visibleLimit(pathKey: string, required: number): number {
    const base = this.visibleCounts.get(pathKey) ?? JSON_TREE_PAGE_SIZE;
    return Math.max(base, required, this.directRequiredCounts.get(pathKey) ?? 0);
  }

  showMore(pathKey: string, currentVisible: number): void {
    this.visibleCounts.set(pathKey, currentVisible + JSON_TREE_PAGE_SIZE);
    this.emit();
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }
}

export interface LeafMatchRef {
  index: number;
  start: number;
  end: number;
}

export interface LeafMatchBuckets {
  key?: LeafMatchRef[];
  value?: LeafMatchRef[];
}

export type MatchIndex = ReadonlyMap<string, LeafMatchBuckets>;

export function buildMatchIndex(matches: readonly JsonMatch[] | undefined): MatchIndex {
  const index = new Map<string, LeafMatchBuckets>();
  if (!matches) return index;

  for (let matchIndex = 0; matchIndex < matches.length; matchIndex += 1) {
    const match = matches[matchIndex];
    if (!match) continue;
    const pathKey = JSON.stringify(match.path);
    let buckets = index.get(pathKey);
    if (!buckets) {
      buckets = {};
      index.set(pathKey, buckets);
    }
    const ref: LeafMatchRef = { index: matchIndex, start: match.start, end: match.end };
    if (match.part === "key") {
      if (buckets.key) buckets.key.push(ref);
      else buckets.key = [ref];
    } else if (buckets.value) {
      buckets.value.push(ref);
    } else {
      buckets.value = [ref];
    }
  }

  return index;
}

export function pickRevealTarget(
  matches: readonly JsonMatch[] | undefined,
  activeMatchIndex: number | null,
): JsonMatch | undefined {
  if (!matches || matches.length === 0) return undefined;
  if (activeMatchIndex !== null && activeMatchIndex >= 0 && activeMatchIndex < matches.length) {
    return matches[activeMatchIndex];
  }
  return matches[0];
}

export interface RevealState {
  forcedOpen: ReadonlySet<string>;
  requiredCounts: ReadonlyMap<string, number>;
}

/**
 * Walk the target match path from the real root: every container on the way is
 * forced open and its visible child count is raised past the matched child.
 */
export function buildRevealState(value: unknown, target: JsonMatch | undefined): RevealState {
  if (!target) return { forcedOpen: new Set(), requiredCounts: new Map() };
  return buildPathRevealState(value, target.path);
}

export function buildPathRevealState(
  value: unknown,
  path: readonly JsonPathSegment[],
): RevealState {
  const forcedOpen = new Set<string>();
  const requiredCounts = new Map<string, number>();
  if (path.length === 0) return { forcedOpen, requiredCounts };

  let current: unknown = value;
  let prefix: (string | number)[] = [];

  for (const segment of path) {
    const prefixKey = JSON.stringify(prefix);

    if (Array.isArray(current)) {
      const childIndex = typeof segment === "number" ? segment : Number(segment);
      if (!Number.isInteger(childIndex) || childIndex < 0 || childIndex >= current.length) break;
      forcedOpen.add(prefixKey);
      requiredCounts.set(prefixKey, childIndex + 1);
      current = current[childIndex];
    } else if (current !== null && typeof current === "object") {
      const record = current as Record<string, unknown>;
      const key = String(segment);
      if (!Object.hasOwn(record, key)) break;
      forcedOpen.add(prefixKey);
      const childIndex = Object.keys(record).indexOf(key);
      if (childIndex >= 0) requiredCounts.set(prefixKey, childIndex + 1);
      current = record[key];
    } else {
      break;
    }

    prefix = [...prefix, segment];
  }

  return { forcedOpen, requiredCounts };
}

export type RowLinkState = "none" | "linked" | "linked-pinned" | "descendant";

export function isPathKeyDescendant(candidate: string, ancestor: string): boolean {
  if (candidate === ancestor) return false;
  if (ancestor === "[]") return candidate.startsWith("[");
  return candidate.startsWith(`${ancestor.slice(0, -1)},`);
}

export function parsePathKey(pathKey: string): JsonPathSegment[] {
  try {
    const parsed: unknown = JSON.parse(pathKey);
    if (Array.isArray(parsed)) {
      return parsed.filter(
        (segment): segment is JsonPathSegment =>
          typeof segment === "string" || typeof segment === "number",
      );
    }
  } catch {
    // Fall through to the root path.
  }
  return [];
}

/**
 * Linked-field selection lives outside React so hovering bytes can re-style
 * only the affected JSON rows instead of re-rendering the whole tree.
 */
export class TreeLinkStore {
  private linkedPathKey: string | null = null;
  private pinned = false;
  private readonly listeners = new Set<() => void>();

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  setLink(pathKey: string | null, pinned: boolean): void {
    if (this.linkedPathKey === pathKey && this.pinned === pinned) return;
    this.linkedPathKey = pathKey;
    this.pinned = pinned;
    this.emit();
  }

  rowState(nodePathKey: string): RowLinkState {
    if (this.linkedPathKey === null) return "none";
    if (nodePathKey === this.linkedPathKey) {
      return this.pinned ? "linked-pinned" : "linked";
    }
    if (isPathKeyDescendant(nodePathKey, this.linkedPathKey)) return "descendant";
    return "none";
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }
}

export function escapeJsonFragment(fragment: string): string {
  const quoted = JSON.stringify(fragment);
  if (typeof quoted !== "string" || quoted.length < 2) return fragment;
  return quoted.slice(1, -1);
}

export function childPathKey(parentPathKey: string, segment: string | number): string {
  const encoded = JSON.stringify(segment);
  return parentPathKey === "[]" ? `[${encoded}]` : `${parentPathKey.slice(0, -1)},${encoded}]`;
}

export function isContainerValue(value: unknown): value is Record<string, unknown> | unknown[] {
  return value !== null && typeof value === "object";
}
