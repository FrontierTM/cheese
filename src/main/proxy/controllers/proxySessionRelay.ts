import type { CustomPayloadDecoder } from "@shared/codecs";
import type { PacketDirection, PacketProvenance, ProtocolState } from "@shared/contracts/models";
import { proxyRewritten, RELAYED_PACKET } from "@shared/protocol/provenance";
import { type ProtocolClient, packetIdFromBuffer } from "@/main/protocol/catalog";
import { buildCaptureRecord } from "./proxyPacketCapture";
import type {
  CaptureRecordInput,
  PacketGate,
  PacketGateDecision,
  PacketGateInput,
  PacketInterceptDecision,
  PacketInterceptor,
} from "./proxySessionTypes";

export interface ProxySessionRelayOptions {
  version: string;
  decodeCustomPayload?: CustomPayloadDecoder;
  capture: (record: CaptureRecordInput) => void;
  local: ProtocolClient;
  upstream: () => ProtocolClient | undefined;
  interceptPacket?: PacketInterceptor;
  /** Optional async gate (intercept queue) applied after script hooks. */
  gatePacket?: PacketGate;
}

interface ForwardPacket {
  raw: Buffer;
  data: unknown;
  provenance: PacketProvenance;
}

const ALLOW: PacketGateDecision = { action: "allow" };

function isPromiseLike<T>(value: T | Promise<T>): value is Promise<T> {
  return typeof (value as { then?: unknown } | null)?.then === "function";
}

function canWrite(client: ProtocolClient): boolean {
  return !client.ended && !client.socket?.destroyed;
}

function readPacketId(raw: Buffer): number {
  try {
    return packetIdFromBuffer(raw);
  } catch {
    return 0;
  }
}

/** Raw packet forwarding, serialization, and capture-record creation for one session. */
export class ProxySessionRelay {
  constructor(private readonly options: ProxySessionRelayOptions) {}

  serializeOn(client: ProtocolClient, name: string, params: Record<string, unknown>): Buffer {
    return Buffer.from(client.serializer.createPacketBuffer({ name, params }));
  }

  capture(
    direction: PacketDirection,
    state: ProtocolState,
    name: string,
    raw: Buffer,
    data: unknown,
    provenance: PacketProvenance = RELAYED_PACKET,
  ): void {
    this.options.capture(
      buildCaptureRecord({
        version: this.options.version,
        direction,
        state,
        name,
        raw,
        data,
        provenance,
        decodeCustomPayload: this.options.decodeCustomPayload,
        timestamp: Date.now(),
      }),
    );
  }

  forwardToLocal(
    raw: Buffer,
    state: ProtocolState,
    name: string,
    data: unknown,
    provenance: PacketProvenance = RELAYED_PACKET,
    record = true,
  ): void {
    this.forward("incoming", this.options.local, state, name, raw, data, provenance, record);
  }

  forwardToUpstream(
    raw: Buffer,
    state: ProtocolState,
    name: string,
    data: unknown,
    provenance: PacketProvenance = RELAYED_PACKET,
  ): void {
    const upstream = this.options.upstream();
    if (!upstream) return;
    this.forward("outgoing", upstream, state, name, raw, data, provenance, true);
  }

  /**
   * Run script hooks, then the optional intercept gate. Gate decisions resolve
   * in FIFO order, so writes and captures preserve traffic order even while
   * earlier packets are paused.
   */
  private forward(
    direction: PacketDirection,
    target: ProtocolClient,
    state: ProtocolState,
    name: string,
    raw: Buffer,
    data: unknown,
    provenance: PacketProvenance,
    record: boolean,
  ): void {
    if (!canWrite(target)) return;
    const prepared = this.prepareForward(direction, state, name, raw, data, provenance);
    if (!prepared) return;

    const gate = this.options.gatePacket;
    if (!gate) {
      this.deliver(target, direction, state, name, prepared, record);
      return;
    }

    const input: PacketGateInput = {
      version: this.options.version,
      state,
      direction,
      name,
      packetId: readPacketId(prepared.raw),
      data: prepared.data,
      raw: prepared.raw,
      timestamp: Date.now(),
    };

    let pending: PacketGateDecision | Promise<PacketGateDecision>;
    try {
      pending = gate(input);
    } catch {
      pending = ALLOW;
    }

    if (isPromiseLike(pending)) {
      void pending.then(
        (decision) => this.finishGated(target, direction, state, name, prepared, decision, record),
        () => this.finishGated(target, direction, state, name, prepared, ALLOW, record),
      );
      return;
    }
    this.finishGated(target, direction, state, name, prepared, pending, record);
  }

  private finishGated(
    target: ProtocolClient,
    direction: PacketDirection,
    state: ProtocolState,
    name: string,
    prepared: ForwardPacket,
    decision: PacketGateDecision,
    record: boolean,
  ): void {
    if (!canWrite(target) || decision.action === "drop") return;
    if (decision.action === "replace") {
      this.deliver(
        target,
        direction,
        state,
        name,
        {
          raw: decision.raw,
          data: decision.data,
          provenance: proxyRewritten("intercept_rewritten"),
        },
        record,
      );
      return;
    }
    this.deliver(target, direction, state, name, prepared, record);
  }

  private deliver(
    target: ProtocolClient,
    direction: PacketDirection,
    state: ProtocolState,
    name: string,
    packet: ForwardPacket,
    record: boolean,
  ): void {
    target.writeRaw(packet.raw);
    if (record) this.capture(direction, state, name, packet.raw, packet.data, packet.provenance);
  }

  /** Run the script interceptor before forwarding; null drops the packet. */
  private prepareForward(
    direction: PacketDirection,
    state: ProtocolState,
    name: string,
    raw: Buffer,
    data: unknown,
    provenance: PacketProvenance,
  ): ForwardPacket | null {
    const interceptor = this.options.interceptPacket;
    if (!interceptor) return { raw, data, provenance };

    let decision: PacketInterceptDecision;
    try {
      decision = interceptor({
        version: this.options.version,
        state,
        direction,
        name,
        packetId: readPacketId(raw),
        data,
        raw,
        timestamp: Date.now(),
      });
    } catch {
      // A failing hook must never stop or corrupt packet forwarding.
      decision = { action: "allow" };
    }

    if (decision.action === "drop") return null;
    if (decision.action === "replace") {
      return {
        raw: decision.raw,
        data: decision.data,
        provenance: proxyRewritten("script_rewritten"),
      };
    }
    return { raw, data, provenance };
  }
}
