import type { CustomPayloadDecoder } from "@shared/codecs";
import type { PacketDirection, PacketProvenance, ProtocolState } from "@shared/contracts/models";
import { RELAYED_PACKET } from "@shared/protocol/provenance";
import type { ProtocolClient } from "@/main/protocol/catalog";
import { buildCaptureRecord } from "./proxyPacketCapture";
import type { CaptureRecordInput } from "./proxySessionTypes";

export interface ProxySessionRelayOptions {
  sessionId: number;
  version: string;
  decodeCustomPayload?: CustomPayloadDecoder;
  capture: (record: CaptureRecordInput) => void;
  local: ProtocolClient;
  upstream: () => ProtocolClient | undefined;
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
    this.options.local.writeRaw(raw);
    if (record) this.capture("incoming", state, name, raw, data, provenance);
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
    upstream.writeRaw(raw);
    this.capture("outgoing", state, name, raw, data, provenance);
  }
}
