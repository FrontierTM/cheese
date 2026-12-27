import type {
  ByteRange,
  ContentView,
  JsonMatch,
  PacketSearchResult,
} from "@shared/contracts/models";
import {
  packetMetadataText,
  type QueryEvalPlan,
  type QueryLeaf,
  type QueryNode,
  testLeafMetadata,
  testStringMatcher,
} from "@shared/search";
import { getRawLatin1, getStringsText, type SearchablePacket } from "./searchIndexes";
import {
  type CollectedJsonMatch,
  EMPTY_SCAN,
  type JsonScan,
  type RangeScan,
  scanByteTokens,
  scanHexText,
  scanJson,
  scanRegex,
  scanText,
} from "./searchScanners";

export { buildJsonSearchLeaves, buildStringsText, type SearchablePacket } from "./searchIndexes";

/** Matches kept per view for highlighting; counts stop at the same cap. */
export const MAX_MATCHES_PER_VIEW = 400;

export interface PacketMatchDetails {
  hex: ByteRange[];
  strings: ByteRange[];
  json: JsonMatch[];
  counts: Record<ContentView, number>;
  truncated: boolean;
}

interface EvalOptions {
  collect: boolean;
  cap: number;
}

interface EvalOutcome {
  matched: boolean;
  counts: Record<ContentView, number>;
  strings: ByteRange[];
  hex: ByteRange[];
  json: CollectedJsonMatch[];
  truncated: boolean;
}

function sortAndDedupeRanges(
  ranges: ByteRange[],
  cap: number,
): { ranges: ByteRange[]; truncated: boolean } {
  ranges.sort((left, right) => left.start - right.start || left.end - right.end);
  const result: ByteRange[] = [];
  let truncated = false;
  for (const range of ranges) {
    const previous = result[result.length - 1];
    if (previous && previous.start === range.start && previous.end === range.end) continue;
    if (result.length >= cap) {
      truncated = true;
      break;
    }
    result.push(range);
  }
  return { ranges: result, truncated };
}

function sortAndDedupeJson(
  matches: CollectedJsonMatch[],
  cap: number,
): { matches: CollectedJsonMatch[]; truncated: boolean } {
  matches.sort(
    (left, right) =>
      left.order - right.order ||
      left.match.start - right.match.start ||
      left.match.end - right.match.end,
  );
  const result: CollectedJsonMatch[] = [];
  let truncated = false;
  let previousKey = "";
  for (const entry of matches) {
    const key = `${entry.order}:${entry.match.part}:${entry.match.start}:${entry.match.end}`;
    if (key === previousKey) continue;
    previousKey = key;
    if (result.length >= cap) {
      truncated = true;
      break;
    }
    result.push(entry);
  }
  return { matches: result, truncated };
}

function evaluatePacketQuery(
  packet: SearchablePacket,
  plan: QueryEvalPlan,
  options: EvalOptions,
): EvalOutcome {
  const { collect, cap } = options;
  const emptyOutcome: EvalOutcome = {
    matched: true,
    counts: { strings: 0, json: 0, hex: 0 },
    strings: [],
    hex: [],
    json: [],
    truncated: false,
  };
  const ast = plan.ast;
  if (!ast) return emptyOutcome;

  const counts: Record<ContentView, number> = { strings: 0, json: 0, hex: 0 };
  const strings: ByteRange[] = [];
  const hex: ByteRange[] = [];
  const json: CollectedJsonMatch[] = [];
  let truncated = false;

  let metaOriginal: string | null = null;
  let metaLower: string | null = null;
  const metadata = () => {
    if (metaOriginal === null) {
      metaOriginal = packetMetadataText(packet);
      metaLower = metaOriginal.toLowerCase();
    }
    return { original: metaOriginal, lower: metaLower ?? metaOriginal };
  };

  const recordRanges = (view: "strings" | "hex", scan: RangeScan): boolean => {
    if (scan.count === 0) return false;
    if (scan.truncated) truncated = true;
    if (collect) {
      const target = view === "strings" ? strings : hex;
      const room = Math.max(0, cap - target.length);
      if (scan.ranges.length > room) truncated = true;
      for (let index = 0; index < Math.min(room, scan.ranges.length); index += 1) {
        target.push(scan.ranges[index]!);
      }
    } else {
      const next = counts[view] + scan.count;
      if (next > cap) truncated = true;
      counts[view] = Math.min(cap, next);
    }
    return true;
  };

  const recordJson = (scan: JsonScan): boolean => {
    if (scan.count === 0) return false;
    if (scan.truncated) truncated = true;
    if (collect) {
      const room = Math.max(0, cap - json.length);
      if (scan.matches.length > room) truncated = true;
      for (let index = 0; index < Math.min(room, scan.matches.length); index += 1) {
        json.push(scan.matches[index]!);
      }
    } else {
      const next = counts.json + scan.count;
      if (next > cap) truncated = true;
      counts.json = Math.min(cap, next);
    }
    return true;
  };

  const evaluateContentLeaf = (leaf: QueryLeaf): boolean => {
    if (packet.metadataOnly) {
      // Payload content was dropped on arrival; only metadata-scoped plain text can match.
      if (leaf.kind !== "text" || !plan.textScopes.includes("meta")) return false;
      const meta = metadata();
      return testStringMatcher(leaf.matcher, meta.original, meta.lower);
    }
    switch (leaf.kind) {
      case "strings":
        return recordRanges(
          "strings",
          scanText(getStringsText(packet), leaf.matcher, collect, cap),
        );
      case "json":
        return recordJson(scanJson(packet, leaf.matcher, collect, cap));
      case "hex": {
        const pattern = leaf.pattern;
        if (pattern.type === "bytes") {
          return recordRanges("hex", scanByteTokens(packet.raw, pattern.bytes, collect, cap));
        }
        if (pattern.type === "text") {
          return recordRanges("hex", scanHexText(packet.raw, pattern.text, collect, cap));
        }
        return recordRanges("hex", scanRegex(pattern.regex, getRawLatin1(packet), collect, cap));
      }
      case "text": {
        let matched = false;
        if (plan.textScopes.includes("meta")) {
          const meta = metadata();
          if (testStringMatcher(leaf.matcher, meta.original, meta.lower)) matched = true;
        }
        for (const scope of plan.textScopes) {
          if (scope === "meta") continue;
          if (scope === "strings") {
            if (
              recordRanges("strings", scanText(getStringsText(packet), leaf.matcher, collect, cap))
            ) {
              matched = true;
            }
          } else if (scope === "json") {
            if (recordJson(scanJson(packet, leaf.matcher, collect, cap))) matched = true;
          } else if (scope === "hex") {
            const scan =
              leaf.matcher.type === "regex"
                ? scanRegex(leaf.matcher.regex, getRawLatin1(packet), collect, cap)
                : leaf.matcher.type === "literal"
                  ? scanHexText(packet.raw, leaf.matcher.value, collect, cap)
                  : EMPTY_SCAN;
            if (recordRanges("hex", scan)) matched = true;
          }
        }
        return matched;
      }
      default:
        return false;
    }
  };

  const leafCache = new Map<QueryLeaf, boolean>();
  const evaluateLeaf = (leaf: QueryLeaf): boolean => {
    const cached = leafCache.get(leaf);
    if (cached !== undefined) return cached;
    let result: boolean;
    switch (leaf.kind) {
      case "in":
        result = true;
        break;
      case "text":
      case "strings":
      case "json":
      case "hex":
        result = evaluateContentLeaf(leaf);
        break;
      default: {
        const meta = metadata();
        result = testLeafMetadata(leaf, packet, meta.original, meta.lower);
        break;
      }
    }
    leafCache.set(leaf, result);
    return result;
  };

  const evaluateNode = (node: QueryNode): boolean => {
    switch (node.kind) {
      case "leaf":
        return evaluateLeaf(node.leaf);
      case "not":
        return !evaluateNode(node.child);
      case "and":
        for (const child of node.children) {
          if (!evaluateNode(child)) return false;
        }
        return true;
      case "or":
        for (const child of node.children) {
          if (evaluateNode(child)) return true;
        }
        return false;
    }
  };

  const matched = evaluateNode(ast);

  // For matching packets, also evaluate content leaves skipped by short-circuiting
  // so every content term that matches the packet is reported for highlighting.
  if (matched) {
    for (const leaf of plan.contentLeaves) {
      if (!leafCache.has(leaf)) evaluateLeaf(leaf);
    }
  }

  if (collect) {
    const sortedStrings = sortAndDedupeRanges(strings, cap);
    const sortedHex = sortAndDedupeRanges(hex, cap);
    const sortedJson = sortAndDedupeJson(json, cap);
    if (sortedStrings.truncated || sortedHex.truncated || sortedJson.truncated) truncated = true;
    counts.strings = sortedStrings.ranges.length;
    counts.hex = sortedHex.ranges.length;
    counts.json = sortedJson.matches.length;
    return {
      matched,
      counts,
      strings: sortedStrings.ranges,
      hex: sortedHex.ranges,
      json: sortedJson.matches,
      truncated,
    };
  }

  return { matched, counts, strings, hex, json, truncated };
}

/**
 * Search the capture: returns one summary per matching packet with content
 * views/counts for badges. Metadata-only queries still work (views stay empty).
 */
export function searchPacketList(
  packets: readonly SearchablePacket[],
  plan: QueryEvalPlan,
  cap = MAX_MATCHES_PER_VIEW,
): PacketSearchResult[] {
  const results: PacketSearchResult[] = [];
  for (const packet of packets) {
    const outcome = evaluatePacketQuery(packet, plan, { collect: false, cap });
    if (!outcome.matched) continue;
    const views: ContentView[] = [];
    if (outcome.counts.strings > 0) views.push("strings");
    if (outcome.counts.json > 0) views.push("json");
    if (outcome.counts.hex > 0) views.push("hex");
    results.push({
      id: packet.id,
      views,
      counts: {
        strings: outcome.counts.strings,
        json: outcome.counts.json,
        hex: outcome.counts.hex,
      },
    });
  }
  return results;
}

/** Collect match locations for one packet (for detail highlighting/navigation). */
export function getPacketMatchDetails(
  packet: SearchablePacket,
  plan: QueryEvalPlan,
  cap = MAX_MATCHES_PER_VIEW,
): PacketMatchDetails {
  const outcome = evaluatePacketQuery(packet, plan, { collect: true, cap });
  return {
    hex: outcome.hex,
    strings: outcome.strings,
    json: outcome.json.map((entry) => entry.match),
    counts: outcome.counts,
    truncated: outcome.truncated,
  };
}

/** True when the packet satisfies the query (used for alerts). */
export function packetMatchesPlan(packet: SearchablePacket, plan: QueryEvalPlan): boolean {
  if (!plan.ast) return true;
  return evaluatePacketQuery(packet, plan, { collect: false, cap: 1 }).matched;
}
