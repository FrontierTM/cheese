import type { CustomPayloadDecoder } from "@shared/codecs";
import type { PacketDirection, PacketProvenance, ProtocolState } from "@shared/contracts/models";
import { proxyRewritten, RELAYED_PACKET } from "@shared/protocol/provenance";
import { type ProtocolClient, packetIdFromBuffer } from "@/main/protocol/catalog";
import { buildCaptureRecord } from "./proxyPacketCapture";
import type {
  CaptureRecordInput,
  PacketInterceptDecision,
  PacketInterceptor,
} from "./proxySessionTypes";

export interface ProxySessionRelayOptions {
  sessionId: number;
  version: string;
  decodeCustomPayload?: CustomPayloadDecoder;
  capture: (record: CaptureRecordInput) => void;
  local: ProtocolClient;
  upstream: () => ProtocolClient | undefined;
  interceptPacket?: PacketInterceptor;
}

interface ForwardPacket {
  raw: Buffer;
  data: unknown;
  provenance: PacketProvenance;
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
        sessionId: this.options.sessionId,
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
    const packet = this.prepareForward("incoming", state, name, raw, data, provenance);
    if (!packet) return;
    this.options.local.writeRaw(packet.raw);
    if (record) this.capture("incoming", state, name, packet.raw, packet.data, packet.provenance);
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
    const packet = this.prepareForward("outgoing", state, name, raw, data, provenance);
    if (!packet) return;
    upstream.writeRaw(packet.raw);
    this.capture("outgoing", state, name, packet.raw, packet.data, packet.provenance);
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

    let packetId = 0;
    try {
      packetId = packetIdFromBuffer(raw);
    } catch {
      packetId = 0;
    }

    let decision: PacketInterceptDecision;
    try {
      decision = interceptor({
        sessionId: this.options.sessionId,
        version: this.options.version,
        state,
        direction,
        name,
        packetId,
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
