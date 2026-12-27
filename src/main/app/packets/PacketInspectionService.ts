import {
  type ActionResult,
  DEFAULT_WIKI_URL,
  type PacketContentMatches,
  type PacketDetail,
  type PacketFieldMap,
  type PacketRowPreview,
  type PacketWikiTarget,
  type SearchPacketsData,
} from "@shared/contracts/models";
import { buildQueryEvalPlan, parseSearchQuery, type QueryEvalPlan } from "@shared/search";
import { resolvePacketWikiTarget } from "@shared/wiki";
import { fail, ok } from "@/main/actionResult";
import type { PacketStore } from "@/main/capture/PacketStore";
import { formatFullHex, formatFullJson } from "@/main/capture/preview/formatters";
import { getPacketMatchDetails, searchPacketList } from "@/main/capture/search/searchEngine";
import { getProtocolVersion } from "@/main/protocol/catalog";
import { invalidPacketIdFailure, isValidPacketId, metadataOnlyFailure } from "./packetAccess";

const MAX_PACKET_PREVIEW_BATCH = 256;

/** Validated packet inspection/search RPC handlers backed by the in-memory PacketStore. */
export class PacketInspectionService {
  constructor(private readonly packetStore: PacketStore) {}

  getPacketDetail(id: unknown): ActionResult<{ detail: PacketDetail | null }> {
    if (!isValidPacketId(id)) return invalidPacketIdFailure();
    return ok({ detail: this.packetStore.getDetail(id) });
  }

  getPacketPreviews(ids: unknown): ActionResult<{ previews: PacketRowPreview[] }> {
    if (!Array.isArray(ids) || ids.length > MAX_PACKET_PREVIEW_BATCH) {
      return fail(
        "invalid_packet",
        "Invalid packet",
        "The packet identifier list is invalid or too large.",
      );
    }
    const unique: number[] = [];
    const seen = new Set<number>();
    for (const id of ids) {
      if (!isValidPacketId(id)) return invalidPacketIdFailure();
      if (seen.has(id)) continue;
      seen.add(id);
      unique.push(id);
    }
    return ok({ previews: this.packetStore.getRowPreviews(unique) });
  }

  getPacketFullJson(id: unknown): ActionResult<{ json: string; length: number }> {
    if (!isValidPacketId(id)) return invalidPacketIdFailure();
    const unavailable = metadataOnlyFailure<{ json: string; length: number }>(this.packetStore, id);
    if (unavailable) return unavailable;
    const stored = this.packetStore.getRaw(id);
    if (!stored) {
      return fail(
        "packet_not_found",
        "Packet no longer available",
        "This packet was removed from the capture before its full JSON could be rendered.",
      );
    }
    try {
      const json = formatFullJson(stored.data);
      return ok({ json, length: json.length });
    } catch (error) {
      return fail(
        "json_render_failed",
        "Could not build the full JSON",
        "Cheese could not serialize this packet for the tree viewer.",
        undefined,
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  getPacketFullHex(id: unknown): ActionResult<{
    hexDump: string;
    rawHex: string;
    byteLength: number;
  }> {
    if (!isValidPacketId(id)) return invalidPacketIdFailure();
    const unavailable = metadataOnlyFailure<{
      hexDump: string;
      rawHex: string;
      byteLength: number;
    }>(this.packetStore, id);
    if (unavailable) return unavailable;
    const stored = this.packetStore.getRaw(id);
    if (!stored) {
      return fail(
        "packet_not_found",
        "Packet no longer available",
        "This packet was removed from the capture before its full hex dump could be rendered.",
      );
    }
    try {
      return ok(formatFullHex(stored.raw));
    } catch (error) {
      return fail(
        "hex_render_failed",
        "Could not build the full hex dump",
        "Cheese could not format this packet for the hex viewer.",
        undefined,
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  getPacketFieldMap(id: unknown): ActionResult<{ fieldMap: PacketFieldMap | null }> {
    if (!isValidPacketId(id)) return invalidPacketIdFailure();
    if (!this.packetStore.getSummary(id)) {
      return fail(
        "packet_not_found",
        "Packet no longer available",
        "This packet was removed from the capture before its fields could be mapped.",
      );
    }
    return ok({ fieldMap: this.packetStore.getFieldMap(id) });
  }

  getPacketWikiTarget(id: unknown): ActionResult<{ target: PacketWikiTarget }> {
    if (!isValidPacketId(id)) return invalidPacketIdFailure();
    const summary = this.packetStore.getSummary(id);
    if (!summary) {
      return fail(
        "packet_not_found",
        "Packet no longer available",
        "This packet was removed from the capture before its wiki section could be resolved.",
      );
    }
    try {
      const protocol = getProtocolVersion(summary.version);
      const target = resolvePacketWikiTarget({
        version: summary.version,
        protocol,
        state: summary.state,
        direction: summary.direction,
        name: summary.name,
        wikiUrl: DEFAULT_WIKI_URL,
      });
      return ok({ target });
    } catch (error) {
      return fail(
        "wiki_reference_failed",
        "Could not resolve the wiki section",
        "Cheese could not resolve this packet against the protocol wiki page.",
        undefined,
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  private prepareSearchQuery(
    query: unknown,
  ): ActionResult<{ normalized: string; plan: QueryEvalPlan }> {
    if (typeof query !== "string") {
      return fail("invalid_query", "Invalid search query", "The search query must be text.");
    }
    const normalized = query.trim();
    const parsed = parseSearchQuery(normalized);
    const blocking = parsed.diagnostics.find((diagnostic) => diagnostic.kind === "error");
    if (blocking) {
      return fail("invalid_query", "Invalid search query", blocking.message);
    }
    this.packetStore.flush();
    return ok({ normalized, plan: buildQueryEvalPlan(parsed) });
  }

  searchPackets(query: unknown): ActionResult<SearchPacketsData> {
    const prepared = this.prepareSearchQuery(query);
    if (!prepared.ok) return prepared;
    const matches = searchPacketList(this.packetStore.listStored(), prepared.data.plan);
    return ok({ query: prepared.data.normalized, matches });
  }

  getPacketMatches(id: unknown, query: unknown): ActionResult<PacketContentMatches> {
    if (!isValidPacketId(id)) return invalidPacketIdFailure();
    const prepared = this.prepareSearchQuery(query);
    if (!prepared.ok) return prepared;
    const stored = this.packetStore.getStored(id);
    if (!stored) {
      return fail(
        "packet_not_found",
        "Packet no longer available",
        "This packet was removed from the capture before its matches could be highlighted.",
      );
    }
    const details = getPacketMatchDetails(stored, prepared.data.plan);
    return ok({ id, query: prepared.data.normalized, ...details });
  }
}
