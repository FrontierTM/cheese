import type { PacketDirection, PacketProvenance, ProtocolState } from "@shared/contracts/models";
import { toJsonSafe } from "@/main/capture/preview/jsonSafe";

export type SessionPacketSource = "bot" | "session";

/** One live packet observed from a bot or proxied session. */
export interface PacketObservation {
  timestamp?: number;
  direction: PacketDirection;
  state: ProtocolState;
  name: string;
  data: unknown;
  /** Wire payload (packet id + body) when the source can provide it. */
  raw?: Buffer;
  provenance?: PacketProvenance;
  packetId?: number;
  /** Minecraft version of the session that produced this packet, when known. */
  version?: string;
}

export interface PacketClearEvent {
  type: "clear";
  source: SessionPacketSource;
  latestSequence: number;
}

export type SessionPacketListener = (
  update: { type: "packet"; event: SessionPacketEvent } | PacketClearEvent,
) => void;

export interface SessionPacketEvent extends PacketObservation {
  timestamp: number;
  sequence: number;
  source: SessionPacketSource;
}

export interface PacketWaitOptions {
  count: number;
  timeoutMs: number;
  lookbackMs: number;
  sinceSequence?: number;
}

export interface PacketWaitResult {
  packets: SessionPacketEvent[];
  timedOut: boolean;
  cancelled: boolean;
  waitedMs: number;
  latestSequence: number;
}

interface PacketWaiter {
  source: SessionPacketSource;
  predicate: (event: SessionPacketEvent) => boolean;
  count: number;
  packets: SessionPacketEvent[];
  startedAt: number;
  timer: ReturnType<typeof setTimeout> | null;
  resolve: (result: PacketWaitResult) => void;
}

const DEFAULT_MAX_EVENTS = 2000;

/**
 * Bounded live packet journal shared by Mineflayer bots and proxied sessions.
 * It powers packet waiting and recent-packet debugging without relying on the
 * proxy capture, so bot traffic is observable too.
 */
export class SessionPacketMonitor {
  private readonly events: SessionPacketEvent[] = [];
  private readonly waiters = new Set<PacketWaiter>();
  private readonly listeners = new Set<SessionPacketListener>();
  private sequence = 0;

  constructor(
    private readonly options: {
      now?: () => number;
      maxEvents?: number;
    } = {},
  ) {}

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }

  get latestSequence(): number {
    return this.sequence;
  }

  record(source: SessionPacketSource, observation: PacketObservation): void {
    const { raw, ...observationFields } = observation;
    const event: SessionPacketEvent = {
      ...observationFields,
      ...(raw && raw.length > 0 ? { raw: Buffer.from(raw) } : {}),
      data: toJsonSafe(observation.data),
      timestamp: this.now(),
      sequence: ++this.sequence,
      source,
    };
    this.events.push(event);
    const maxEvents = Math.max(1, Math.trunc(this.options.maxEvents ?? DEFAULT_MAX_EVENTS));
    if (this.events.length > maxEvents) {
      this.events.splice(0, this.events.length - maxEvents);
    }
    this.notify({ type: "packet", event });
    if (this.waiters.size > 0) this.dispatch(event);
  }

  /** Subscribe to every recorded packet and source-clearing event. */
  subscribe(listener: SessionPacketListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(update: { type: "packet"; event: SessionPacketEvent } | PacketClearEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(update);
      } catch {
        // Debug listeners must never break packet recording.
      }
    }
  }

  snapshot(source: SessionPacketSource): SessionPacketEvent[] {
    return this.events.filter((event) => event.source === source);
  }

  clearSource(source: SessionPacketSource): void {
    this.clearEvents(source);
    this.cancelWaiters(source);
  }

  /** Remove one source's stored events without cancelling pending waits. */
  clearEvents(source: SessionPacketSource): number {
    let cleared = 0;
    for (let index = this.events.length - 1; index >= 0; index -= 1) {
      if (this.events[index]?.source === source) {
        this.events.splice(index, 1);
        cleared += 1;
      }
    }
    this.notify({ type: "clear", source, latestSequence: this.sequence });
    return cleared;
  }

  /** Resolve pending waits for a source without discarding its packet journal. */
  cancelWaiters(source: SessionPacketSource): void {
    for (const waiter of [...this.waiters]) {
      if (waiter.source === source) this.finish(waiter, "cancelled");
    }
  }

  waitForMatch(
    source: SessionPacketSource,
    predicate: (event: SessionPacketEvent) => boolean,
    options: PacketWaitOptions,
  ): Promise<PacketWaitResult> {
    const count = Math.max(1, Math.trunc(options.count));
    const startedAt = this.now();
    const timeoutMs = Math.max(0, Math.trunc(options.timeoutMs));
    const lookbackMs = Math.max(0, Math.trunc(options.lookbackMs));
    const sinceSequence = options.sinceSequence ?? 0;
    const initial: SessionPacketEvent[] = [];

    if (lookbackMs > 0) {
      const cutoff = startedAt - lookbackMs;
      for (let index = this.events.length - 1; index >= 0 && initial.length < count; index -= 1) {
        const event = this.events[index];
        if (!event || event.source !== source) continue;
        if (event.sequence <= sinceSequence || event.timestamp < cutoff) continue;
        if (this.matches(predicate, event)) initial.unshift(event);
      }
    }

    if (initial.length >= count) {
      return Promise.resolve({
        packets: initial.slice(0, count),
        timedOut: false,
        cancelled: false,
        waitedMs: Math.max(0, this.now() - startedAt),
        latestSequence: this.sequence,
      });
    }

    return new Promise((resolve) => {
      const waiter: PacketWaiter = {
        source,
        predicate,
        count,
        packets: initial,
        startedAt,
        timer: null,
        resolve,
      };
      waiter.timer = setTimeout(() => this.finish(waiter, "timedOut"), timeoutMs);
      waiter.timer.unref?.();
      this.waiters.add(waiter);
    });
  }

  dispose(): void {
    for (const waiter of [...this.waiters]) this.finish(waiter, "cancelled");
    this.events.length = 0;
    this.listeners.clear();
  }

  private dispatch(event: SessionPacketEvent): void {
    for (const waiter of [...this.waiters]) {
      if (waiter.source !== event.source) continue;
      if (!this.matches(waiter.predicate, event)) continue;
      waiter.packets.push(event);
      if (waiter.packets.length >= waiter.count) this.finish(waiter, "matched");
    }
  }

  private matches(
    predicate: (event: SessionPacketEvent) => boolean,
    event: SessionPacketEvent,
  ): boolean {
    try {
      return predicate(event);
    } catch {
      return false;
    }
  }

  private finish(waiter: PacketWaiter, outcome: "matched" | "timedOut" | "cancelled"): void {
    if (!this.waiters.delete(waiter)) return;
    if (waiter.timer) clearTimeout(waiter.timer);
    waiter.timer = null;
    const matched = outcome === "matched" && waiter.packets.length >= waiter.count;
    waiter.resolve({
      packets: matched ? waiter.packets.slice(0, waiter.count) : waiter.packets,
      timedOut: outcome === "timedOut" || (outcome === "matched" && !matched),
      cancelled: outcome === "cancelled",
      waitedMs: Math.max(0, this.now() - waiter.startedAt),
      latestSequence: this.sequence,
    });
  }
}
