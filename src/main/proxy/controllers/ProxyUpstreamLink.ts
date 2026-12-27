import { createConnection } from "node:net";
import type { PacketDirection, PacketProvenance, ProtocolState } from "@shared/contracts/models";
import { buildUpstreamHandshakeHost } from "@shared/protocol/handshake";
import { proxyGenerated } from "@shared/protocol/provenance";
import { getProtocolVersion, type ProtocolClient, protocol } from "@/main/protocol/catalog";
import { installResilientDeserializer } from "@/main/proxy/packetResilience";
import { buildLoginSignature } from "./proxyChatHelpers";
import { isLocalStateCompatibleForForward } from "./proxySessionErrors";
import type { HandshakePacket } from "./proxySessionHandshake";
import type { ProxySessionOptions } from "./proxySessionTypes";

export interface QueuedPacket {
  data: unknown;
  name: string;
  state: ProtocolState;
  raw: Buffer;
}

export interface ProxyUpstreamLinkHost {
  options: ProxySessionOptions;
  codecVersion: string;
  effectiveUuid: string;
  upstream: () => ProtocolClient | undefined;
  setUpstream: (client: ProtocolClient) => void;
  resetUpstreamState: () => void;
  setUpstreamState: (state: ProtocolState) => void;
  isStopping: () => boolean;
  getLocalState: () => ProtocolState;
  getUpstreamState: () => ProtocolState;
  gotLocalLoginStart: () => boolean;
  statusMode: () => boolean;
  serializeOn: (client: ProtocolClient, name: string, params: Record<string, unknown>) => Buffer;
  capture: (
    direction: PacketDirection,
    state: ProtocolState,
    name: string,
    raw: Buffer,
    data: unknown,
    provenance?: PacketProvenance,
  ) => void;
  forwardToUpstream: (raw: Buffer, state: ProtocolState, name: string, data: unknown) => void;
  onPacket: (data: unknown, meta: { name: string; state: string }, raw: Buffer) => void;
  onError: (error: Error) => void;
  onEnd: () => void;
}

/** Owns the upstream socket/client creation, handshake, login-start, and pre-connect queue. */
export class ProxyUpstreamLink {
  private pendingHandshake?: HandshakePacket;
  private pendingForUpstream: QueuedPacket[] = [];
  private upstreamReady = false;
  private loginStartSent = false;

  constructor(private readonly host: ProxyUpstreamLinkHost) {}

  isReady(): boolean {
    return this.upstreamReady;
  }

  queueForUpstream(packet: QueuedPacket): void {
    this.pendingForUpstream.push(packet);
  }

  start(nextState: 1 | 2 | 3, handshake: HandshakePacket): void {
    this.pendingHandshake = handshake;
    const socket = createConnection({
      host: this.host.options.targetHost,
      port: this.host.options.targetPort,
    });
    const upstream = new protocol.Client(false, this.host.codecVersion);
    this.host.setUpstream(upstream);
    this.host.resetUpstreamState();
    installResilientDeserializer(upstream, {
      version: this.host.options.version,
      state: "handshaking",
      direction: "incoming",
    });

    upstream.on("packet", (data, meta, buffer) => {
      this.host.onPacket(
        data,
        meta as { name: string; state: string },
        Buffer.from(buffer as Buffer),
      );
    });
    upstream.on("error", (error) => this.host.onError(error));
    upstream.on("end", () => this.host.onEnd());
    upstream.once("connect", () => this.onConnected(nextState));
    upstream.setSocket(socket);
  }

  /** Send the login_start packet once the upstream is ready in the login state. */
  sendLoginStart(): void {
    const upstream = this.host.upstream();
    if (!upstream || !this.upstreamReady || this.loginStartSent) return;
    if (this.host.getUpstreamState() !== "login") return;

    const params: Record<string, unknown> = {
      username: this.host.options.identity.username,
      playerUUID: this.host.effectiveUuid,
    };
    params.signature = buildLoginSignature(
      this.host.options.version,
      this.host.options.identity.profileKeys,
    );

    const raw = this.host.serializeOn(upstream, "login_start", params);
    upstream.writeRaw(raw);
    this.host.capture(
      "outgoing",
      "login",
      "login_start",
      raw,
      params,
      proxyGenerated("login_start"),
    );
    this.loginStartSent = true;
  }

  private onConnected(nextState: 1 | 2 | 3): void {
    if (this.host.isStopping() || !this.host.upstream()) return;
    this.upstreamReady = true;

    const success = this.sendHandshake(nextState);
    if (!success) return;

    if (nextState !== 1) {
      this.host.setUpstreamState("login");
      if (this.host.gotLocalLoginStart()) this.sendLoginStart();
    } else {
      this.host.setUpstreamState("status");
    }

    const queued = this.pendingForUpstream;
    this.pendingForUpstream = [];
    for (const packet of queued) {
      if (packet.name === "login_start") continue;
      if (nextState === 1 && !this.host.statusMode()) continue;
      if (
        !isLocalStateCompatibleForForward(
          this.host.getLocalState(),
          this.host.getUpstreamState(),
          packet.state,
        )
      ) {
        continue;
      }
      this.host.forwardToUpstream(packet.raw, packet.state, packet.name, packet.data);
    }
  }

  private sendHandshake(nextState: 1 | 2 | 3): boolean {
    const handshake = this.pendingHandshake;
    const upstream = this.host.upstream();
    if (!handshake || !upstream) return false;

    const protocolVersion =
      nextState === 1 ? handshake.protocolVersion : getProtocolVersion(this.host.options.version);
    const handshakeHost = buildUpstreamHandshakeHost({
      targetHost: this.host.options.targetHost,
      spoofHost: this.host.options.spoofHost,
      configuredForgeFml: this.host.options.forgeFml,
      clientServerHost: handshake.serverHost,
      protocolVersion,
    });
    const raw = this.host.serializeOn(upstream, "set_protocol", {
      protocolVersion,
      serverHost: handshakeHost,
      serverPort: this.host.options.targetPort,
      nextState,
    });

    upstream.writeRaw(raw);
    this.host.capture(
      "outgoing",
      "handshaking",
      "set_protocol",
      raw,
      {
        protocolVersion,
        serverHost: handshakeHost,
        serverPort: this.host.options.targetPort,
        nextState,
      },
      proxyGenerated("handshake"),
    );
    return true;
  }
}
