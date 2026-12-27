import type {
  AppError,
  PacketDirection,
  PacketProvenance,
  ProtocolState,
} from "@shared/contracts/models";
import { proxyGenerated, proxyRewritten, RELAYED_PACKET } from "@shared/protocol/provenance";
import { loadVersionData, type ProtocolClient } from "@/main/protocol/catalog";
import { getInvalidPacketMetadata } from "@/main/proxy/packetResilience";
import {
  answerEncryptionRequest,
  type EncryptionIdentity,
  type EncryptionRequest,
  type SessionJoinClient,
} from "@/main/proxy/upstreamEncryption";
import { authFailureError } from "./proxySessionErrors";
import { setCompression } from "./proxySessionSupport";
import type { SessionIdentity } from "./proxySessionTypes";

export interface ProxyLoginHost {
  version: string;
  identity: SessionIdentity;
  joinServer?: SessionJoinClient;
  spoofUuid?: string;
  effectiveUuid: string;
  upstream: () => ProtocolClient | undefined;
  local: () => ProtocolClient;
  upstreamState: () => ProtocolState;
  isStopping: () => boolean;
  serializeOn: (client: ProtocolClient, name: string, params: Record<string, unknown>) => Buffer;
  forwardToLocal: (raw: Buffer, state: ProtocolState, name: string, data: unknown) => void;
  capture: (
    direction: PacketDirection,
    state: ProtocolState,
    name: string,
    raw: Buffer,
    data: unknown,
    provenance?: PacketProvenance,
  ) => void;
  writeLocal: (raw: Buffer) => void;
  writeUpstream: (raw: Buffer) => void;
  setUpstreamState: (state: ProtocolState) => void;
  setLocalState: (state: ProtocolState) => void;
  setAwaitingLocalConfigAck: (awaiting: boolean) => void;
  setUpstreamEncrypted: () => void;
  setChatServerIdentity: (serverUuid: string | undefined) => void;
  scheduleShutdown: (delayMs: number) => void;
  reportError: (error: AppError) => void;
  kickLocal: (message: string) => void;
}

/** Handles upstream login packets: encryption, compression, success, and disconnects. */
export class ProxyLoginController {
  private encryptionInFlight = false;

  constructor(private readonly host: ProxyLoginHost) {}

  handlePacket(name: string, data: unknown, raw: Buffer): void {
    if (getInvalidPacketMetadata(data)) {
      // Unparseable login packets are relayed unchanged and flagged; never use
      // synthetic data to drive encryption/compression/login transitions.
      this.host.forwardToLocal(raw, "login", name, data);
      if (name === "disconnect") this.host.scheduleShutdown(180);
      return;
    }
    if (name === "encryption_begin") {
      void this.handleEncryption(data as EncryptionRequest);
      return;
    }

    if (name === "compress" || name === "set_compression") {
      this.handleCompression(data as { threshold: number }, raw, name);
      return;
    }

    if (name === "success") {
      this.handleLoginSuccess(data as Record<string, unknown>, raw);
      return;
    }

    if (name === "disconnect") {
      this.host.forwardToLocal(raw, "login", name, data);
      this.host.scheduleShutdown(180);
      return;
    }

    this.host.forwardToLocal(raw, "login", name, data);
  }

  private async handleEncryption(request: EncryptionRequest): Promise<void> {
    const upstream = this.host.upstream();
    if (!upstream || this.encryptionInFlight) return;
    this.encryptionInFlight = true;

    const identity: EncryptionIdentity = {
      accessToken: this.host.identity.accessToken,
      profileId: this.host.identity.profileId,
      profileKeys: this.host.identity.profileKeys,
    };

    try {
      await answerEncryptionRequest(
        upstream,
        request,
        identity,
        this.host.version,
        this.host.joinServer,
      );
      this.host.setUpstreamEncrypted();
    } catch (error) {
      this.encryptionInFlight = false;
      if (this.host.isStopping()) return;
      this.host.reportError(authFailureError(error));
      this.host.kickLocal("Minecraft authentication failed.");
      return;
    }
  }

  private handleCompression(packet: { threshold: number }, raw: Buffer, name: string): void {
    const upstream = this.host.upstream();
    if (!upstream) return;
    const threshold = Number(packet.threshold);

    // Enable decoding on the upstream socket before the next compressed packet arrives.
    setCompression(upstream, threshold);

    // The local client must see this packet uncompressed, then enable compression itself.
    this.host.writeLocal(raw);
    setCompression(this.host.local(), threshold);
    this.host.capture("incoming", this.host.upstreamState(), name, raw, packet);
  }

  private handleLoginSuccess(data: Record<string, unknown>, raw: Buffer): void {
    const upstream = this.host.upstream();
    if (!upstream) return;

    // The server-assigned UUID, before any local spoof-UUID rewrite, is what
    // the real client compares against its account profile to decide whether
    // secure chat signing is available on this connection.
    this.host.setChatServerIdentity(typeof data.uuid === "string" ? data.uuid : undefined);

    let buffer = raw;
    let packetData: unknown = data;
    let provenance: PacketProvenance = RELAYED_PACKET;

    if (this.host.spoofUuid?.trim() && typeof data.uuid === "string") {
      const rewritten = { ...data, uuid: this.host.effectiveUuid };
      buffer = this.host.serializeOn(this.host.local(), "success", rewritten);
      packetData = rewritten;
      provenance = proxyRewritten("spoofed_uuid");
    }

    this.host.writeLocal(buffer);
    this.host.capture("incoming", "login", "success", buffer, packetData, provenance);

    const dataVersion = loadVersionData(this.host.version);
    if (dataVersion.supportFeature("hasConfigurationState")) {
      const ack = this.host.serializeOn(upstream, "login_acknowledged", {});
      this.host.writeUpstream(ack);
      this.host.capture(
        "outgoing",
        "login",
        "login_acknowledged",
        ack,
        {},
        proxyGenerated("login_acknowledged"),
      );
      this.host.setUpstreamState("configuration");
      this.host.setAwaitingLocalConfigAck(true);
    } else {
      this.host.setUpstreamState("play");
      this.host.setLocalState("play");
    }
  }
}
