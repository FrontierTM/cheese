import { matchesTextQuery } from "@/main/bots/botState";
import type {
  PacketClearEvent,
  SessionPacketEvent,
  SessionPacketSource,
} from "@/main/bots/SessionPacketMonitor";
import { buildPacketPredicate } from "@/main/bots/sessionQueries";
import { summarizePacket } from "./packetSummary";

export interface CaptureFilterInput {
  name?: string;
  names?: string[];
  direction?: "incoming" | "outgoing";
  directions?: Array<"incoming" | "outgoing">;
  state?: SessionPacketEvent["state"];
  states?: Array<SessionPacketEvent["state"]>;
  contains?: string;
  regex?: string;
  caseSensitive?: boolean;
  source?: SessionPacketSource;
  maxEvents?: number;
}

interface CapturedPacket {
  sequence: number;
  timestamp: number;
  source: SessionPacketSource;
  direction: SessionPacketEvent["direction"];
  state: SessionPacketEvent["state"];
  name: string;
  category: string;
  summary: string;
  windowId: number | null;
  stateId: number | null;
  data: unknown;
  raw?: Buffer;
}

interface CaptureRecord {
  id: string;
  label: string | null;
  active: boolean;
  filter: CaptureFilterInput;
  startedAt: number;
  stoppedAt: number | null;
  latestSequence: number;
  totalCaptured: number;
  dropped: number;
  packets: CapturedPacket[];
}

export interface CaptureListOptions {
  sinceSequence?: number;
  name?: string;
  names?: string[];
  direction?: "incoming" | "outgoing";
  limit?: number;
  order?: "oldest" | "newest";
  includeData?: boolean;
  includeRawHex?: boolean;
}

function compileFilter(filter: CaptureFilterInput): (event: SessionPacketEvent) => boolean {
  const names = [...(filter.names ?? []), ...(filter.name ? [filter.name] : [])].filter(Boolean);
  const directions = [
    ...(filter.directions ?? []),
    ...(filter.direction ? [filter.direction] : []),
  ];
  const states = [...(filter.states ?? []), ...(filter.state ? [filter.state] : [])];
  const matchesText = buildPacketPredicate({
    contains: filter.contains,
    regex: filter.regex,
    caseSensitive: filter.caseSensitive,
  });
  return (event) => {
    if (filter.source && event.source !== filter.source) return false;
    if (directions.length > 0 && !directions.includes(event.direction)) return false;
    if (states.length > 0 && !states.includes(event.state)) return false;
    if (names.length > 0 && !names.some((pattern) => matchesTextQuery(event.name, pattern))) {
      return false;
    }
    return matchesText(event);
  };
}

export class PacketCaptures {
  private readonly captures = new Map<string, CaptureRecord>();
  private activeIds: string[] = [];
  private nextId = 1;
  private maxCaptures = 12;

  constructor(private readonly now: () => number = () => Date.now()) {}

  handleMonitorUpdate(
    update: { type: "packet"; event: SessionPacketEvent } | PacketClearEvent,
  ): void {
    if (update.type !== "packet") return;
    if (this.activeIds.length === 0) return;
    for (const id of [...this.activeIds]) {
      const record = this.captures.get(id);
      if (!record?.active) continue;
      const predicate = compileFilter(record.filter);
      if (!predicate(update.event)) continue;
      const summary = summarizePacket(
        update.event.name,
        update.event.direction,
        update.event.data,
        update.event.version,
      );
      const packet: CapturedPacket = {
        sequence: update.event.sequence,
        timestamp: update.event.timestamp,
        source: update.event.source,
        direction: update.event.direction,
        state: update.event.state,
        name: update.event.name,
        category: summary.category,
        summary: summary.summary,
        windowId: summary.windowId,
        stateId: summary.stateId,
        data: update.event.data,
        ...(update.event.raw ? { raw: Buffer.from(update.event.raw) } : {}),
      };
      record.packets.push(packet);
      record.totalCaptured += 1;
      record.latestSequence = update.event.sequence;
      const maxEvents = Math.max(1, Math.trunc(record.filter.maxEvents ?? 2000));
      if (record.packets.length > maxEvents) {
        record.packets.splice(0, record.packets.length - maxEvents);
        record.dropped += 1;
      }
    }
  }

  start(input: CaptureFilterInput & { label?: string }): Record<string, unknown> {
    const { label, ...filter } = input;
    const id = `capture-${this.nextId++}`;
    const record: CaptureRecord = {
      id,
      label: label ?? null,
      active: true,
      filter,
      startedAt: this.now(),
      stoppedAt: null,
      latestSequence: 0,
      totalCaptured: 0,
      dropped: 0,
      packets: [],
    };
    this.captures.set(id, record);
    this.activeIds.push(id);
    this.trimCaptures();
    return {
      captureId: id,
      active: true,
      startedAt: record.startedAt,
      filter,
      label: record.label,
    };
  }

  stop(captureId?: string): Record<string, unknown> {
    const record = this.resolveCapture(captureId, true);
    if (!record) {
      return { captureId: captureId ?? null, stopped: false, active: false, total: 0, events: [] };
    }
    if (record.active) {
      record.active = false;
      record.stoppedAt = this.now();
      this.activeIds = this.activeIds.filter((id) => id !== record.id);
    }
    const events = this.serializePackets(record, {
      includeData: true,
      includeRawHex: false,
      order: "oldest",
    });
    return {
      captureId: record.id,
      stopped: true,
      active: false,
      startedAt: record.startedAt,
      stoppedAt: record.stoppedAt,
      durationMs: Math.max(0, (record.stoppedAt ?? this.now()) - record.startedAt),
      total: record.totalCaptured,
      count: events.length,
      latestSequence: record.latestSequence,
      events,
    };
  }

  get(captureId?: string, options: CaptureListOptions = {}): Record<string, unknown> {
    const record = this.resolveCapture(captureId, false);
    if (!record) {
      return {
        captureId: captureId ?? null,
        found: false,
        active: false,
        total: 0,
        count: 0,
        events: [],
      };
    }
    const events = this.serializePackets(record, {
      ...options,
      includeData: options.includeData ?? true,
      includeRawHex: options.includeRawHex ?? false,
    });
    return {
      captureId: record.id,
      found: true,
      label: record.label,
      active: record.active,
      startedAt: record.startedAt,
      stoppedAt: record.stoppedAt,
      durationMs: Math.max(0, (record.stoppedAt ?? this.now()) - record.startedAt),
      filter: record.filter,
      total: record.totalCaptured,
      count: events.length,
      dropped: record.dropped,
      latestSequence: record.latestSequence,
      events,
    };
  }

  private serializePackets(
    record: CaptureRecord,
    options: CaptureListOptions,
  ): Array<Record<string, unknown>> {
    let packets = record.packets.filter((packet) => {
      if (options.sinceSequence !== undefined && packet.sequence <= options.sinceSequence) {
        return false;
      }
      if (options.direction && packet.direction !== options.direction) return false;
      if (options.name && !matchesTextQuery(packet.name, options.name)) return false;
      return (
        !options.names?.length ||
        options.names.some((pattern) => matchesTextQuery(packet.name, pattern))
      );
    });
    if (options.order === "newest") packets = [...packets].reverse();
    const limit = Math.max(1, Math.trunc(options.limit ?? 500));
    return packets.slice(0, limit).map((packet) => ({
      sequence: packet.sequence,
      timestamp: packet.timestamp,
      source: packet.source,
      direction: packet.direction,
      state: packet.state,
      name: packet.name,
      category: packet.category,
      summary: packet.summary,
      windowId: packet.windowId,
      stateId: packet.stateId,
      ...(options.includeRawHex && packet.raw
        ? { rawBytes: packet.raw.length, rawHex: packet.raw.toString("hex") }
        : {}),
      ...(options.includeData ? { data: packet.data } : {}),
    }));
  }

  private resolveCapture(
    captureId: string | undefined,
    preferActive: boolean,
  ): CaptureRecord | null {
    if (captureId !== undefined) {
      return this.captures.get(captureId) ?? null;
    }
    if (preferActive && this.activeIds.length > 0) {
      const id = this.activeIds[this.activeIds.length - 1];
      return id ? (this.captures.get(id) ?? null) : null;
    }
    let latest: CaptureRecord | null = null;
    for (const record of this.captures.values()) {
      if (!latest || record.startedAt >= latest.startedAt) latest = record;
    }
    return latest;
  }

  private trimCaptures(): void {
    while (this.captures.size > this.maxCaptures) {
      const oldestKey = this.captures.keys().next().value as string | undefined;
      if (!oldestKey) break;
      this.captures.delete(oldestKey);
      this.activeIds = this.activeIds.filter((id) => id !== oldestKey);
    }
  }
}
