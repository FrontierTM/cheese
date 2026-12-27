import type { ContentView, PacketSummary, ProtocolState } from "@shared/contracts/models";
import { payloadBasePacketName, payloadIdentifierFromName } from "@shared/protocol/customPayload";
import { packetProvenanceSearchText } from "@shared/protocol/provenance";
import { formatBytes, formatPacketId } from "@shared/text/format";
import { rangeContains, testExactMatcher, testStringMatcher } from "./searchMatchers";
import type {
  ParsedSearchQuery,
  QueryDiagnostic,
  QueryLeaf,
  QueryNode,
  TextScope,
} from "./searchTypes";

/* ------------------------------------------------------------------ */
/* Metadata haystack and metadata-only evaluation                       */
/* ------------------------------------------------------------------ */

const STATE_LABELS: Record<ProtocolState, string> = {
  handshaking: "Handshake",
  status: "Status",
  login: "Login",
  configuration: "Configuration",
  play: "Play",
};

export function packetMetadataText(summary: PacketSummary): string {
  const hex = summary.packetId.toString(16);
  const channel = summary.channel ?? payloadIdentifierFromName(summary.name);
  const baseName = payloadBasePacketName(summary.name);
  return [
    summary.name,
    baseName !== summary.name ? baseName : "",
    channel ?? "",
    summary.codec?.id ?? "",
    summary.codec?.label ?? "",
    summary.codec?.status ?? "",
    packetProvenanceSearchText(summary.provenance),
    summary.validity ?? "",
    summary.diagnostic ?? "",
    summary.metadataOnly ? "metadata-only payload not retained" : "",
    formatPacketId(summary.packetId),
    `0x${hex}`,
    hex,
    String(summary.packetId),
    summary.state,
    STATE_LABELS[summary.state],
    summary.direction,
    summary.direction === "incoming" ? "server to client" : "client to server",
    summary.version,
    `session ${summary.sessionId}`,
    formatBytes(summary.length),
  ]
    .join(" ")
    .toLowerCase();
}

export function testLeafMetadata(
  leaf: QueryLeaf,
  summary: PacketSummary,
  metaOriginal: string,
  metaLower: string,
): boolean {
  switch (leaf.kind) {
    case "in":
      return true;
    case "text":
      return testStringMatcher(leaf.matcher, metaOriginal, metaLower);
    case "packet": {
      const baseName = payloadBasePacketName(summary.name);
      return leaf.matchers.some(
        (matcher) =>
          testExactMatcher(matcher, summary.name) ||
          (baseName !== summary.name && testExactMatcher(matcher, baseName)),
      );
    }
    case "channel": {
      const channel = summary.channel ?? payloadIdentifierFromName(summary.name);
      return (
        channel !== null && leaf.matchers.some((matcher) => testExactMatcher(matcher, channel))
      );
    }
    case "id":
      return rangeContains(leaf.ranges, summary.packetId);
    case "dir":
      return leaf.directions.includes(summary.direction);
    case "state":
      return leaf.states.includes(summary.state);
    case "origin":
      return leaf.provenances.includes(summary.provenance.kind);
    case "session":
      return rangeContains(leaf.ranges, summary.sessionId);
    case "version":
      return leaf.matchers.some((matcher) => testExactMatcher(matcher, summary.version));
    case "size":
      return rangeContains(leaf.ranges, summary.length);
    case "strings":
    case "json":
    case "hex":
      return false;
  }
}

export function walkQueryLeaves(node: QueryNode | null, visit: (leaf: QueryLeaf) => void): void {
  if (!node) return;
  switch (node.kind) {
    case "leaf":
      visit(node.leaf);
      return;
    case "not":
      walkQueryLeaves(node.child, visit);
      return;
    case "and":
    case "or":
      for (const child of node.children) walkQueryLeaves(child, visit);
  }
}

/**
 * Evaluate a query that does not need payload content against a packet summary.
 * Returns false for content queries; use main-process search for those.
 */
export function evaluateSummaryQuery(parsed: ParsedSearchQuery, summary: PacketSummary): boolean {
  if (parsed.requiresContent) return false;
  if (!parsed.ast) return true;
  const metaOriginal = packetMetadataText(summary);
  const metaLower = metaOriginal.toLowerCase();

  const evaluate = (node: QueryNode): boolean => {
    switch (node.kind) {
      case "leaf":
        return testLeafMetadata(node.leaf, summary, metaOriginal, metaLower);
      case "not":
        return !evaluate(node.child);
      case "and":
        return node.children.every(evaluate);
      case "or":
        return node.children.some(evaluate);
    }
  };

  return evaluate(parsed.ast);
}

/** Evaluation plan shared by the main-process content engine and callers. */
export interface QueryEvalPlan {
  ast: QueryNode | null;
  textScopes: TextScope[];
  /** Leaves that can produce payload content hits (content qualifiers + content-scoped text). */
  contentLeaves: QueryLeaf[];
  preferredViews: ContentView[];
}

export function buildQueryEvalPlan(parsed: ParsedSearchQuery): QueryEvalPlan {
  const contentLeaves: QueryLeaf[] = [];
  walkQueryLeaves(parsed.ast, (leaf) => {
    if (leaf.kind === "strings" || leaf.kind === "json" || leaf.kind === "hex") {
      contentLeaves.push(leaf);
    } else if (leaf.kind === "text" && parsed.textScopes.some((scope) => scope !== "meta")) {
      contentLeaves.push(leaf);
    }
  });
  return {
    ast: parsed.ast,
    textScopes: parsed.textScopes,
    contentLeaves,
    preferredViews: parsed.preferredViews,
  };
}

export function hasBlockingDiagnostics(parsed: ParsedSearchQuery): boolean {
  return parsed.diagnostics.some((diagnostic) => diagnostic.kind === "error");
}

/** First message worth showing in the UI (errors before incomplete hints). */
export function primaryDiagnostic(parsed: ParsedSearchQuery): QueryDiagnostic | undefined {
  return (
    parsed.diagnostics.find((diagnostic) => diagnostic.kind === "error") ??
    parsed.diagnostics.find((diagnostic) => diagnostic.kind === "incomplete") ??
    parsed.diagnostics.find((diagnostic) => diagnostic.kind === "hint")
  );
}
