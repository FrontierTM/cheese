import {
  coerceInterceptData,
  formatInterceptJson,
  type InterceptConfig,
  type InterceptPausedPacket,
  type InterceptQueueItem,
  type InterceptSnapshot,
  interceptConfigMatchesPacket,
  MAX_INTERCEPT_QUEUE,
  readInterceptJson,
} from "@shared/intercept";
import { isRecord } from "@shared/validation/guards";
import type { SerializePacketInput } from "@/main/protocol/packetSerialize";
import { validatePacketData } from "@/main/protocol/packetSyntax";
import type {
  PacketGateDecision,
  PacketGateInput,
} from "@/main/proxy/controllers/proxySessionTypes";

const ALLOW: PacketGateDecision = { action: "allow" };
const DROP: PacketGateDecision = { action: "drop" };

export interface InterceptBrokerOptions {
  config: InterceptConfig;
  /** Re-encode edited JSON back into a wire packet. Throws on codec errors. */
  encodePacket: (input: SerializePacketInput) => Buffer;
  /** Called synchronously after queue or config changes. */
  onChanged: () => void;
}

export type InterceptQueueActionResult =
  { ok: true } | { ok: false; error: string; code?: "invalid_packet_syntax" };

interface HeldPacket {
  id: string;
  status: InterceptQueueItem["status"];
  input: PacketGateInput;
  json: string | null;
  rawHex: string | null;
  resolve: (decision: PacketGateDecision) => void;
}

function noLongerPaused(): InterceptQueueActionResult {
  return { ok: false, error: "That packet is no longer paused." };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function formatPausedJson(data: unknown): string {
  try {
    return formatInterceptJson(data);
  } catch (error) {
    return JSON.stringify(
      { error: "Packet data could not be formatted as JSON.", detail: errorMessage(error) },
      null,
      2,
    );
  }
}

/**
 * FIFO interrupt queue for the active session (proxied relay traffic or a
 * Mineflayer bot's incoming/outgoing packets). Packets pass through synchronously
 * when interception is off (or nothing is held and no rule matches). A matching
 * packet pauses; every later packet waits behind it until the paused head is
 * forwarded or dropped, then non-matching queued packets release in order until
 * the next match pauses.
 */
export class InterceptBroker {
  private readonly held: HeldPacket[] = [];
  private config: InterceptConfig;
  private nextId = 0;
  private closed = false;

  constructor(private readonly options: InterceptBrokerOptions) {
    this.config = structuredClone(options.config);
  }

  /** Gate entry point for ProxySessionRelay. */
  gate(input: PacketGateInput): PacketGateDecision | Promise<PacketGateDecision> {
    if (this.closed) return ALLOW;
    if (this.held.length === 0) {
      return interceptConfigMatchesPacket(this.config, input) ? this.enqueue(input, true) : ALLOW;
    }
    return this.held.length >= MAX_INTERCEPT_QUEUE ? DROP : this.enqueue(input, false);
  }

  snapshot(): InterceptSnapshot {
    const head = this.pausedHead();
    return {
      config: structuredClone(this.config),
      queue: this.held.map((entry) => this.toQueueItem(entry)),
      pausedId: head?.id ?? null,
    };
  }

  getPausedPacket(id: string): InterceptPausedPacket | null {
    const head = this.pausedHead();
    if (!head || head.id !== id) return null;
    return {
      ...this.toQueueItem(head),
      json: head.json ?? "{}",
      rawHex: head.rawHex ?? "",
    };
  }

  /**
   * Resolve the paused head. Omitted or unchanged JSON forwards the original
   * wire bytes; changed JSON is aligned, validated, re-encoded, and forwarded
   * as a rewrite. Invalid syntax or encoding errors leave the packet paused.
   * Pass unsafe=true to bypass packet syntax validation and field normalization.
   */
  forward(id: string, dataJson?: string | null, unsafe = false): InterceptQueueActionResult {
    const head = this.pausedHead();
    if (!head || head.id !== id) return noLongerPaused();

    let decision: PacketGateDecision = ALLOW;
    if (typeof dataJson === "string") {
      const parsed = readInterceptJson(dataJson);
      if (!parsed.ok) return { ok: false, error: parsed.error };
      if (!isRecord(parsed.value)) {
        return { ok: false, error: "Packet data must be a JSON object." };
      }

      let canonical: string;
      try {
        canonical = formatInterceptJson(parsed.value);
      } catch (error) {
        return { ok: false, error: `Packet JSON could not be prepared: ${errorMessage(error)}` };
      }

      if (canonical !== head.json) {
        let data = coerceInterceptData(parsed.value, head.input.data) as Record<string, unknown>;
        let packetName = head.input.name;
        if (!unsafe) {
          const validation = validatePacketData({
            version: head.input.version,
            state: head.input.state,
            direction: head.input.direction,
            name: head.input.name,
            data,
          });
          if (!validation.ok || validation.packetId === null) {
            return {
              ok: false,
              code: "invalid_packet_syntax",
              error:
                validation.errors.join(" ") ||
                `Invalid ${head.input.name} packet syntax; the edit was not applied.`,
            };
          }
          data = validation.data;
          packetName = validation.name;
        }
        let raw: Buffer;
        try {
          raw = this.options.encodePacket({
            version: head.input.version,
            state: head.input.state,
            direction: head.input.direction,
            name: packetName,
            data,
          });
        } catch (error) {
          return {
            ok: false,
            error: `Could not encode ${packetName}: ${errorMessage(error)}`,
          };
        }
        decision = { action: "replace", raw, data };
      }
    }

    this.resolvePausedHead(decision);
    return { ok: true };
  }

  drop(id: string): InterceptQueueActionResult {
    const head = this.pausedHead();
    if (!head || head.id !== id) return noLongerPaused();
    this.resolvePausedHead(DROP);
    return { ok: true };
  }

  setConfig(config: InterceptConfig): void {
    this.config = structuredClone(config);
    // Disabling interception releases the paused packet and the whole queue.
    if (!this.config.enabled) this.drainAll(ALLOW);
    this.notify();
  }

  /** Session ended: unwind every held forwarding promise and clear the queue. */
  reset(): void {
    if (this.held.length === 0) return;
    this.drainAll(DROP);
    this.notify();
  }

  dispose(): void {
    if (this.closed) return;
    this.closed = true;
    this.drainAll(DROP, false);
  }

  private enqueue(input: PacketGateInput, pauseNow: boolean): Promise<PacketGateDecision> {
    const id = `held-${++this.nextId}`;
    return new Promise<PacketGateDecision>((resolve) => {
      const item: HeldPacket = {
        id,
        status: "queued",
        input,
        json: null,
        rawHex: null,
        resolve,
      };
      this.held.push(item);
      if (pauseNow) this.finishPause(item);
      this.notify();
    });
  }

  private finishPause(item: HeldPacket): void {
    item.status = "paused";
    item.json = formatPausedJson(item.input.data);
    item.rawHex = item.input.raw.toString("hex");
  }

  private pausedHead(): HeldPacket | null {
    const head = this.held[0];
    return head?.status === "paused" ? head : null;
  }

  private resolvePausedHead(decision: PacketGateDecision): void {
    const head = this.held.shift();
    if (!head) return;
    head.resolve(decision);
    this.advance();
    this.notify();
  }

  /** Release queued packets until the next rule match becomes the paused head. */
  private advance(): void {
    while (this.held.length > 0) {
      const head = this.held[0]!;
      if (head.status === "paused") return;
      if (interceptConfigMatchesPacket(this.config, head.input)) {
        this.finishPause(head);
        return;
      }
      this.held.shift();
      head.resolve(ALLOW);
    }
  }

  private drainAll(decision: PacketGateDecision, notify = true): void {
    const items = this.held.splice(0);
    for (const item of items) item.resolve(decision);
    if (notify) this.notify();
  }

  private toQueueItem(entry: HeldPacket): InterceptQueueItem {
    return {
      id: entry.id,
      status: entry.status,
      version: entry.input.version,
      state: entry.input.state,
      direction: entry.input.direction,
      packetId: entry.input.packetId,
      name: entry.input.name,
      length: entry.input.raw.length,
      timestamp: entry.input.timestamp,
    };
  }

  private notify(): void {
    if (this.closed) return;
    this.options.onChanged();
  }
}
