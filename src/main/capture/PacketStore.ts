import type {
  PacketFieldMap,
  PacketRowPreview,
  PacketSummary,
  PacketValidation,
} from "@shared/contracts/models";
import { RELAYED_PACKET } from "@shared/protocol/provenance";
import {
  buildPacketDetail,
  EMPTY_PACKET_PREVIEW,
  formatRowPreview,
  formatRowPreviewHex,
  METADATA_ONLY_ROW_PREVIEW,
} from "@/main/capture/preview/formatters";
import { buildPacketFieldMap } from "@/main/protocol/fieldMap";
import type { CaptureRecordInput } from "@/main/proxy/ProxySession";
import { extractPacketEntityInfo } from "./entityInfo";
import { validateStoredPacket } from "./packetValidation";

export interface StoredPacket extends PacketSummary {
  raw: Buffer;
  data: unknown;
  /** Lazily computed compact decoded-field row preview; `undefined` until requested. */
  rowPreview?: string;
  rowPreviewResolved?: boolean;
  /** Lazily computed field-to-byte map; `undefined` until requested. */
  fieldMap?: PacketFieldMap | null;
  fieldMapResolved?: boolean;
  /** Lazily computed decode/round-trip validity; `undefined` until requested. */
  validation?: PacketValidation | null;
  validationResolved?: boolean;
}

export type PacketStoreEvent =
  | { type: "added"; generation: number; packets: PacketSummary[] }
  | {
      type: "removed";
      generation: number;
      ids: number[];
      reason: "evicted" | "deleted" | "cleared";
    };

export interface PacketStoreOptions {
  maxPackets?: number;
  maxBytes?: number;
  batchDelayMs?: number;
  onEvent?: (event: PacketStoreEvent) => void;
  now?: () => number;
}

const DEFAULT_MAX_PACKETS = Number.POSITIVE_INFINITY;
const DEFAULT_MAX_BYTES = Number.POSITIVE_INFINITY;
const DEFAULT_BATCH_DELAY_MS = 60;

function toSummary(packet: StoredPacket): PacketSummary {
  const {
    raw: _raw,
    data: _data,
    rowPreview: _rowPreview,
    rowPreviewResolved: _rowPreviewResolved,
    fieldMap: _fieldMap,
    fieldMapResolved: _fieldMapResolved,
    validation: _validation,
    validationResolved: _validationResolved,
    ...summary
  } = packet;
  return summary;
}

/**
 * In-memory capture log. Retention is unbounded by default: every packet is
 * kept until it is deleted, the capture is cleared, or the app exits. Optional
 * `maxPackets`/`maxBytes` limits remain available for explicit bounded stores.
 * Packet bytes never touch disk unless the user explicitly saves one.
 * Notifications are batched so busy play sessions do not flood the webview with
 * one RPC message per packet.
 */
export class PacketStore {
  private readonly maxPackets: number;
  private readonly maxBytes: number;
  private readonly batchDelayMs: number;
  private readonly onEvent?: (event: PacketStoreEvent) => void;
  private readonly packets = new Map<number, StoredPacket>();
  private nextId = 1;
  private totalBytes = 0;
  private generation = 0;
  private pendingAdded: PacketSummary[] = [];
  private pendingEvicted: number[] = [];
  private flushTimer?: ReturnType<typeof setTimeout>;

  constructor(options: PacketStoreOptions = {}) {
    this.maxPackets = options.maxPackets ?? DEFAULT_MAX_PACKETS;
    this.maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
    this.batchDelayMs = options.batchDelayMs ?? DEFAULT_BATCH_DELAY_MS;
    this.onEvent = options.onEvent;
  }

  get size(): number {
    return this.packets.size;
  }

  get bytes(): number {
    return this.totalBytes;
  }

  get currentGeneration(): number {
    return this.generation;
  }

  add(
    input: CaptureRecordInput,
    options: { metadataOnly?: boolean; length?: number } = {},
  ): PacketSummary {
    const id = this.nextId++;
    const metadataOnly = options.metadataOnly === true;
    const length = options.length ?? input.raw.length;
    const entities = metadataOnly
      ? undefined
      : extractPacketEntityInfo({
          version: input.version,
          state: input.state,
          direction: input.direction,
          name: input.name,
          data: input.data,
        });
    const packet: StoredPacket = {
      id,
      sessionId: input.sessionId,
      direction: input.direction,
      state: input.state,
      version: input.version,
      packetId: input.packetId,
      name: input.name,
      ...(input.channel ? { channel: input.channel } : {}),
      ...(input.codec ? { codec: input.codec } : {}),
      provenance: input.provenance ?? RELAYED_PACKET,
      ...(entities ? { entities } : {}),
      ...(input.validity ? { validity: input.validity } : {}),
      ...(input.diagnostic ? { diagnostic: input.diagnostic } : {}),
      ...(metadataOnly ? { metadataOnly: true } : {}),
      length,
      timestamp: input.timestamp,
      raw: metadataOnly ? Buffer.alloc(0) : Buffer.from(input.raw),
      data: metadataOnly ? null : input.data,
      ...(input.validation && !metadataOnly
        ? { validation: input.validation, validationResolved: true }
        : {}),
    };

    this.packets.set(id, packet);
    this.totalBytes += packet.raw.length;
    const summary = toSummary(packet);
    this.pendingAdded.push(summary);
    this.evictIfNeeded();
    this.scheduleFlush();
    return summary;
  }

  getSummary(id: number): PacketSummary | undefined {
    const packet = this.packets.get(id);
    return packet ? toSummary(packet) : undefined;
  }

  getDetail(id: number) {
    const packet = this.packets.get(id);
    if (!packet) return null;
    if (packet.metadataOnly) {
      return {
        ...toSummary(packet),
        preview: { ...EMPTY_PACKET_PREVIEW },
        validation: undefined,
      };
    }
    const validation = this.resolveValidation(packet);
    return {
      ...buildPacketDetail(toSummary(packet), packet.raw, packet.data),
      validation,
    };
  }

  /**
   * Lazy compact decoded-field preview for one stored packet, computed on first
   * request and cached on the entry (released with the packet on eviction).
   */
  getRowPreview(id: number): string | null {
    const packet = this.packets.get(id);
    if (!packet) return null;
    return this.resolveRowPreview(packet);
  }

  /** Batch row previews for visible list rows; missing packet ids are skipped. */
  getRowPreviews(ids: readonly number[]): PacketRowPreview[] {
    const previews: PacketRowPreview[] = [];
    for (const id of ids) {
      const packet = this.packets.get(id);
      if (!packet) continue;
      previews.push({ id, dataPreview: this.resolveRowPreview(packet) });
    }
    return previews;
  }

  private resolveRowPreview(packet: StoredPacket): string {
    if (!packet.rowPreviewResolved) {
      if (packet.metadataOnly) {
        packet.rowPreview = METADATA_ONLY_ROW_PREVIEW;
      } else {
        const invalid =
          packet.validity === "invalid" ||
          (packet.validationResolved && packet.validation?.validity === "invalid");
        packet.rowPreview = invalid
          ? formatRowPreviewHex(packet.raw)
          : formatRowPreview(packet.data);
      }
      packet.rowPreviewResolved = true;
    }
    return packet.rowPreview ?? "{}";
  }

  /**
   * Lazy decode/round-trip validation for one stored packet. Computed on first
   * request and cached on the entry so eviction releases it with the packet.
   */
  getValidation(id: number): PacketValidation | null {
    const packet = this.packets.get(id);
    if (!packet || packet.metadataOnly) return null;
    return this.resolveValidation(packet);
  }

  private resolveValidation(packet: StoredPacket): PacketValidation {
    if (packet.validationResolved && packet.validation) return packet.validation;
    const computed = validateStoredPacket({
      version: packet.version,
      state: packet.state,
      direction: packet.direction,
      name: packet.name,
      raw: packet.raw,
      data: packet.data,
      ...(packet.validity ? { validity: packet.validity } : {}),
      ...(packet.diagnostic ? { diagnostic: packet.diagnostic } : {}),
    });
    packet.validation = computed;
    packet.validationResolved = true;
    if (computed.validity === "invalid") {
      packet.rowPreview = formatRowPreviewHex(packet.raw);
      packet.rowPreviewResolved = true;
    }
    return computed;
  }

  getRaw(id: number): { raw: Buffer; data: unknown; summary: PacketSummary } | undefined {
    const packet = this.packets.get(id);
    if (!packet || packet.metadataOnly) return undefined;
    return { raw: Buffer.from(packet.raw), data: packet.data, summary: toSummary(packet) };
  }

  /**
   * Field-to-byte map for a stored packet, computed on first request and cached
   * on the entry (so eviction/delete releases it with the packet).
   */
  getFieldMap(id: number): PacketFieldMap | null {
    const packet = this.packets.get(id);
    if (!packet) return null;
    if (packet.metadataOnly) return null;
    if (!packet.fieldMapResolved) {
      packet.fieldMap = buildPacketFieldMap({
        version: packet.version,
        state: packet.state,
        direction: packet.direction,
        raw: packet.raw,
      });
      packet.fieldMapResolved = true;
    }
    return packet.fieldMap ?? null;
  }

  getSummaries(): PacketSummary[] {
    return [...this.packets.values()].map(toSummary);
  }

  /** Internal read-only access for search and filter evaluation (do not mutate). */
  listStored(): StoredPacket[] {
    return [...this.packets.values()];
  }

  getStored(id: number): StoredPacket | undefined {
    return this.packets.get(id);
  }

  delete(id: number): boolean {
    this.flush();
    if (!this.packets.has(id)) return false;
    this.removeStored(id);
    this.onEvent?.({
      type: "removed",
      generation: this.generation,
      ids: [id],
      reason: "deleted",
    });
    return true;
  }

  clear(): number {
    this.flush();
    const cleared = this.packets.size;
    if (cleared === 0) return 0;
    this.packets.clear();
    this.totalBytes = 0;
    this.generation += 1;
    this.onEvent?.({
      type: "removed",
      generation: this.generation,
      ids: [],
      reason: "cleared",
    });
    return cleared;
  }

  /** Emits any queued additions immediately. Call before consistent snapshots. */
  flush(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = undefined;
    }

    const added = this.pendingAdded;
    const evicted = this.pendingEvicted;
    this.pendingAdded = [];
    this.pendingEvicted = [];

    if (added.length > 0) {
      this.onEvent?.({ type: "added", generation: this.generation, packets: added });
    }
    if (evicted.length > 0) {
      this.onEvent?.({
        type: "removed",
        generation: this.generation,
        ids: evicted,
        reason: "evicted",
      });
    }
  }

  dispose(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = undefined;
    }
  }

  private scheduleFlush(): void {
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = undefined;
      this.flush();
    }, this.batchDelayMs);
  }

  private removeStored(id: number): void {
    const existing = this.packets.get(id);
    if (!existing) return;
    this.totalBytes -= existing.raw.length;
    this.packets.delete(id);
  }

  private evictIfNeeded(): void {
    while (
      this.packets.size > 0 &&
      (this.packets.size > this.maxPackets || this.totalBytes > this.maxBytes)
    ) {
      const oldestId = this.packets.keys().next().value as number | undefined;
      if (oldestId === undefined) break;
      this.removeStored(oldestId);
      this.pendingEvicted.push(oldestId);
    }
  }
}
