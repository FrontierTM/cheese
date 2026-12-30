import type { Socket } from "node:net";
import type {
  AppError,
  PacketDirection,
  PacketProvenanceReason,
  ProtocolState,
} from "@shared/contracts/models";
import { proxyGenerated, proxyRewritten } from "@shared/protocol/provenance";
import {
  loadVersionData,
  offlineUuid,
  type ProtocolClient,
  packetIdFromBuffer,
  protocol,
  toProtocolState,
} from "@/main/protocol/catalog";
import { deserializePacket } from "@/main/protocol/packetSerialize";
import { validatePacketData } from "@/main/protocol/packetSyntax";
import { readPacketMappings } from "@/main/protocol/packetTypes";
import { ChatSigner } from "@/main/proxy/chat/chatSigning";
import { ProxyChatController } from "@/main/proxy/controllers/ProxyChatController";
import { ProxyLoginController } from "@/main/proxy/controllers/ProxyLoginController";
import { ProxyTransferController } from "@/main/proxy/controllers/ProxyTransferController";
import { ProxyUpstreamLink, type QueuedPacket } from "@/main/proxy/controllers/ProxyUpstreamLink";
import { chatSenderUuid, createChatSigner } from "@/main/proxy/controllers/proxyChatHelpers";
import {
  disconnectPacketForLocalState,
  localConnectionError,
  upstreamConnectError,
  upstreamConnectionError,
} from "@/main/proxy/controllers/proxySessionErrors";
import {
  classifyLocalHandshake,
  type HandshakePacket,
} from "@/main/proxy/controllers/proxySessionHandshake";
import { ProxySessionRelay } from "@/main/proxy/controllers/proxySessionRelay";
import {
  RESEND_MISSING_TARGET_REASON,
  resendRejection,
} from "@/main/proxy/controllers/proxySessionResend";
import { isSocketTeardownError, setCodecState } from "@/main/proxy/controllers/proxySessionSupport";
import type {
  LocalPlayPacketDecision,
  ProxySessionOptions,
  ResendResult,
  SessionIdentity,
} from "@/main/proxy/controllers/proxySessionTypes";
import { installResilientDeserializer } from "./packetResilience";

export type {
  CaptureRecordInput,
  ProxySessionOptions,
  RedirectEndpoint,
  ResendResult,
  SessionIdentity,
  TransferAuthorizationDetails,
  TransferVerdict,
} from "@/main/proxy/controllers/proxySessionTypes";

interface PacketMetaLike {
  name: string;
  state: string;
}

export class ProxySession {
  private readonly local: ProtocolClient;
  private readonly relay: ProxySessionRelay;
  private upstream?: ProtocolClient;
  private readonly options: ProxySessionOptions;
  private readonly codecVersion: string;
  private readonly effectiveUuid: string;
  private readonly localAddress?: string;
  private readonly chat: ProxyChatController;
  private readonly generatedChatSigner: ChatSigner;
  private readonly login: ProxyLoginController;
  private readonly upstreamLink: ProxyUpstreamLink;

  private localState: ProtocolState = "handshaking";
  private upstreamState: ProtocolState = "handshaking";
  private upstreamEncrypted = false;
  private statusMode = false;
  private gotLocalLoginStart = false;
  private awaitingLocalConfigAck = false;
  private pendingConfigReentry = false;
  private bufferedConfigPackets: QueuedPacket[] = [];
  private readonly transfer: ProxyTransferController;
  private finishing = false;
  private ended = false;
  private shutdownTimer?: ReturnType<typeof setTimeout>;
  private statusTimer?: ReturnType<typeof setTimeout>;

  constructor(socket: Socket, options: ProxySessionOptions) {
    this.options = options;
    // minecraft-protocol expects the concrete minecraftVersion label for its
    // codec, which can differ from a minecraft-data bucket key (e.g. 1.8 -> 1.8.8
    // or 1.10-pre1 -> 16w20a).
    this.codecVersion =
      loadVersionData(options.version).version.minecraftVersion ?? options.version;
    this.effectiveUuid = options.spoofUuid?.trim()
      ? options.spoofUuid.trim().toLowerCase()
      : options.identity.uuid;
    this.localAddress = socket.localAddress;
    const chatSigner = createChatSigner({
      version: options.version,
      identity: options.identity,
      chatSigning: options.chatSigning,
      effectiveUuid: this.effectiveUuid,
    });
    this.generatedChatSigner =
      chatSigner ??
      new ChatSigner({
        version: options.version,
        senderUuid: chatSenderUuid(options.identity, this.effectiveUuid),
      });

    const local = new protocol.Client(true, this.codecVersion);
    this.local = local;
    this.relay = new ProxySessionRelay({
      version: options.version,
      decodeCustomPayload: options.decodeCustomPayload,
      capture: options.capture,
      local,
      upstream: () => this.upstream,
      interceptPacket: options.interceptPacket,
      gatePacket: options.gatePacket,
    });
    this.upstreamLink = new ProxyUpstreamLink({
      options,
      codecVersion: this.codecVersion,
      effectiveUuid: this.effectiveUuid,
      upstream: () => this.upstream,
      setUpstream: (client) => {
        this.upstream = client;
      },
      resetUpstreamState: () => {
        this.upstreamState = "handshaking";
      },
      setUpstreamState: (state) => this.setUpstreamState(state),
      isStopping: () => this.ended || this.finishing,
      getLocalState: () => this.localState,
      getUpstreamState: () => this.upstreamState,
      gotLocalLoginStart: () => this.gotLocalLoginStart,
      statusMode: () => this.statusMode,
      serializeOn: (client, name, params) => this.relay.serializeOn(client, name, params),
      capture: (direction, state, name, raw, data, provenance) =>
        this.relay.capture(direction, state, name, raw, data, provenance),
      forwardToUpstream: (raw, state, name, data) =>
        this.relay.forwardToUpstream(raw, state, name, data),
      onPacket: (data, meta, raw) => this.onUpstreamPacket(data, meta, raw),
      onError: (error) => this.onUpstreamError(error),
      onEnd: () => this.onEndpointEnded("upstream"),
    });
    installResilientDeserializer(local, {
      version: options.version,
      state: "handshaking",
      direction: "outgoing",
    });

    local.on("packet", (data, meta, buffer) => {
      this.onLocalPacket(data, meta as PacketMetaLike, Buffer.from(buffer as Buffer));
    });
    local.on("error", (error) => this.onLocalError(error));
    local.on("end", () => this.onEndpointEnded("local"));
    local.setSocket(socket);
    this.transfer = new ProxyTransferController({
      version: options.version,
      targetHost: options.targetHost,
      targetPort: options.targetPort,
      localAddress: this.localAddress,
      authorizeTransfer: options.authorizeTransfer,
      createTransferRedirect: options.createTransferRedirect,
      isActive: () => !this.ended && !this.finishing,
      localState: () => this.localState,
      kickLocal: (message) => this.kickLocal(message),
      reportError: (error) => this.reportError(error),
      forwardOriginalTransfer: (raw, state, data) => {
        this.relay.forwardToLocal(raw, state, "transfer", data);
        this.scheduleShutdown(3000);
      },
      serializeLocalTransfer: (rewritten) =>
        this.relay.serializeOn(this.local, "transfer", rewritten),
      deliverRewrittenTransfer: (raw, state, rewritten) => {
        this.local.writeRaw(raw);
        this.relay.capture(
          "incoming",
          state,
          "transfer",
          raw,
          rewritten,
          proxyRewritten("transfer_redirect"),
        );
        this.scheduleShutdown(3000);
      },
    });
    this.chat = new ProxyChatController({
      signer: chatSigner,
      upstream: () => this.upstream,
      upstreamEncrypted: () => this.upstreamEncrypted,
      localState: () => this.localState,
      upstreamState: () => this.upstreamState,
      writeUpstream: (raw) => this.upstream?.writeRaw(raw),
      serializeOn: (client, name, params) => this.relay.serializeOn(client, name, params),
      captureGenerated: (kind, name, raw, params) => {
        this.relay.capture("outgoing", "play", name, raw, params, proxyGenerated(kind));
      },
      reportError: (error) => this.reportError(error),
    });
    this.login = new ProxyLoginController({
      version: options.version,
      identity: options.identity,
      joinServer: options.joinServer,
      spoofUuid: options.spoofUuid,
      effectiveUuid: this.effectiveUuid,
      upstream: () => this.upstream,
      local: () => this.local,
      upstreamState: () => this.upstreamState,
      isStopping: () => this.ended || this.finishing,
      serializeOn: (client, name, params) => this.relay.serializeOn(client, name, params),
      forwardToLocal: (raw, state, name, data) => this.relay.forwardToLocal(raw, state, name, data),
      capture: (direction, state, name, raw, data, provenance) =>
        this.relay.capture(direction, state, name, raw, data, provenance),
      writeLocal: (raw) => this.local.writeRaw(raw),
      writeUpstream: (raw) => this.upstream?.writeRaw(raw),
      setUpstreamState: (state) => this.setUpstreamState(state),
      setLocalState: (state) => this.setLocalState(state),
      setAwaitingLocalConfigAck: (awaiting) => {
        this.awaitingLocalConfigAck = awaiting;
      },
      setUpstreamEncrypted: () => {
        this.upstreamEncrypted = true;
      },
      setChatServerIdentity: (serverUuid) => this.chat.setServerIdentity(serverUuid),
      scheduleShutdown: (delayMs) => this.scheduleShutdown(delayMs),
      reportError: (error) => this.reportError(error),
      kickLocal: (message) => this.kickLocal(message),
    });
  }

  get isAlive(): boolean {
    return !this.ended;
  }

  resend(
    state: ProtocolState,
    direction: PacketDirection,
    name: string,
    raw: Buffer,
  ): ResendResult {
    const target = direction === "outgoing" ? this.upstream : this.local;
    const targetState = direction === "outgoing" ? this.upstreamState : this.localState;
    const reason = resendRejection({
      state,
      name,
      sessionActive: !this.ended && !this.finishing,
      targetAvailable: Boolean(target),
      targetEnded: target?.ended ?? false,
      targetState,
    });
    if (reason) return { ok: false, reason };
    if (!target) return { ok: false, reason: RESEND_MISSING_TARGET_REASON };

    target.writeRaw(Buffer.from(raw));
    return { ok: true };
  }

  /**
   * Encode and send a script-generated packet to the local client (incoming)
   * or upstream server (outgoing). The packet must target the peer's current
   * protocol state, and scripts may send during login, configuration, or play.
   * Generated packets are validated and normalized unless unsafe is true.
   */
  sendGenerated(
    direction: PacketDirection,
    state: ProtocolState | undefined,
    name: string,
    data: Record<string, unknown>,
    reason: PacketProvenanceReason = "script_sent",
    unsafe = false,
  ): { ok: true; state: ProtocolState } | { ok: false; reason: string } {
    if (this.ended || this.finishing) {
      return { ok: false, reason: "The session is no longer active." };
    }
    const target = direction === "outgoing" ? this.upstream : this.local;
    const targetState = direction === "outgoing" ? this.upstreamState : this.localState;
    if (!target || target.ended) {
      return {
        ok: false,
        reason:
          direction === "outgoing"
            ? "The upstream server is not connected."
            : "The local client is not connected.",
      };
    }
    const resolvedState = state ?? targetState;
    if (resolvedState !== targetState) {
      return {
        ok: false,
        reason: `Cannot send ${name} in state ${resolvedState}; the active session is in ${targetState}.`,
      };
    }
    if (
      resolvedState !== "login" &&
      resolvedState !== "configuration" &&
      resolvedState !== "play"
    ) {
      return {
        ok: false,
        reason: "Scripts can only send packets during login, configuration, or play.",
      };
    }

    let packetName = name;
    let packetData = data;
    if (!unsafe) {
      const validation = validatePacketData({
        version: this.options.version,
        state: resolvedState,
        direction,
        name,
        data,
      });
      if (!validation.ok || validation.packetId === null) {
        return {
          ok: false,
          reason:
            validation.errors.join(" ") ||
            `Invalid ${name} packet syntax; the packet was not sent.`,
        };
      }
      packetName = validation.name;
      packetData = validation.data;
    }

    let raw: Buffer;
    try {
      raw = this.relay.serializeOn(target, packetName, packetData);
    } catch (error) {
      return {
        ok: false,
        reason: `Could not encode ${packetName}: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
    let capturedData = packetData;
    if (direction === "incoming" && reason === "client_injection") {
      try {
        const decoded = deserializePacket({
          version: this.options.version,
          state: resolvedState,
          direction,
          raw,
        });
        if (decoded.name === packetName) capturedData = decoded.data;
      } catch {
        // Keep the validated data if decoding fails; the local client still gets the bytes.
      }
    }
    target.writeRaw(raw);
    this.relay.capture(
      direction,
      resolvedState,
      packetName,
      raw,
      capturedData,
      proxyGenerated(reason),
    );
    return { ok: true, state: resolvedState };
  }

  /** Send a session-control play packet to the server or local client. */
  sendSessionControl(
    direction: PacketDirection,
    name: string,
    data: Record<string, unknown>,
  ): { ok: true } | { ok: false; reason: string } {
    const result = this.sendGenerated(direction, "play", name, data, "session_control", true);
    return result.ok ? { ok: true } : result;
  }

  /** Inject a validated synthetic clientbound play packet into the local client only. */
  sendSessionClientInjection(
    name: string,
    data: Record<string, unknown>,
  ): { ok: true } | { ok: false; reason: string } {
    const result = this.sendGenerated("incoming", "play", name, data, "client_injection", false);
    return result.ok ? { ok: true } : result;
  }

  /** Write raw payload bytes (packet id + body) directly to the upstream server. */
  sendSessionRaw(raw: Buffer): { ok: true } | { ok: false; reason: string } {
    if (this.ended || this.finishing) {
      return { ok: false, reason: "The session is no longer active." };
    }
    if (!this.upstream || this.upstream.ended || this.upstreamState !== "play") {
      return { ok: false, reason: "The upstream server is not connected in play state." };
    }
    if (raw.length === 0) {
      return { ok: false, reason: "Raw packet payload is empty." };
    }
    try {
      this.upstream.writeRaw(Buffer.from(raw));
    } catch (error) {
      return {
        ok: false,
        reason: `Could not write raw packet: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
    let packetId: number | null = null;
    try {
      packetId = packetIdFromBuffer(raw);
    } catch {
      packetId = null;
    }
    const name =
      packetId === null
        ? "raw_payload"
        : (readPacketMappings(this.options.version, "play", "outgoing").find(
            (entry) => entry.packetId === packetId,
          )?.name ?? "raw_payload");
    this.relay.capture(
      "outgoing",
      "play",
      name,
      raw,
      { rawInjection: true },
      proxyGenerated("raw_injection"),
    );
    return { ok: true };
  }

  /** Send a chat message or command as the proxied player. */
  sendSessionChat(text: string): { ok: true } | { ok: false; reason: string } {
    if (this.ended || this.finishing) {
      return { ok: false, reason: "The session is no longer active." };
    }
    if (!this.upstream || this.upstreamState !== "play") {
      return { ok: false, reason: "The upstream server is not in play state." };
    }
    try {
      const packet = this.generatedChatSigner.createGeneratedPacket(text);
      return this.sendSessionControl("outgoing", packet.name, packet.params);
    } catch (error) {
      return {
        ok: false,
        reason: `Could not encode chat: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
  }

  /** Closes the session immediately and releases both sockets. */
  close(): void {
    if (this.ended) return;
    this.ended = true;
    this.clearTimers();
    for (const client of [this.local, this.upstream]) {
      if (!client) continue;
      try {
        client.end();
        client.socket?.destroy();
      } catch {
        // The socket may already be gone; there is nothing left to release.
      }
    }
    this.options.onEnd();
  }

  private clearTimers(): void {
    if (this.shutdownTimer) clearTimeout(this.shutdownTimer);
    if (this.statusTimer) clearTimeout(this.statusTimer);
    this.shutdownTimer = undefined;
    this.statusTimer = undefined;
  }

  private onEndpointEnded(which: "local" | "upstream"): void {
    if (this.ended) return;
    if (which === "upstream" && (this.transfer.inFlight || this.finishing)) {
      // Servers commonly close the old connection right after sending a
      // transfer packet or a disconnect. Keep the local leg alive so the
      // prompt/rewrite or final disconnect can be flushed; the shutdown timer
      // (or the client closing) ends the session.
      return;
    }
    this.ended = true;
    this.clearTimers();
    const other = which === "local" ? this.upstream : this.local;
    try {
      other?.end();
      other?.socket?.destroy();
    } catch {
      // Already closed.
    }
    this.options.onEnd();
  }

  private scheduleShutdown(delayMs: number): void {
    if (this.ended) return;
    this.finishing = true;
    if (this.shutdownTimer) return;
    this.shutdownTimer = setTimeout(() => this.close(), delayMs);
  }

  private reportError(error: AppError): void {
    this.options.onError(error);
  }

  private onLocalError(error: Error): void {
    if (this.ended || this.finishing) return;
    if (isSocketTeardownError(error)) {
      // Clients commonly reset the socket when quitting; that is not a bug.
      this.scheduleShutdown(10);
      return;
    }
    this.reportError(localConnectionError(error));
    this.scheduleShutdown(20);
  }

  private onUpstreamError(error: Error): void {
    if (this.ended || this.finishing) return;

    if (this.transfer.inFlight) {
      return;
    }

    if (this.upstreamLink.isReady() && isSocketTeardownError(error)) {
      // The backend closed or reset its socket. Its kick/disconnect packet (if
      // any) has already been forwarded; a normal reset should not pop an error.
      this.scheduleShutdown(10);
      return;
    }

    if (!this.upstreamLink.isReady()) {
      this.reportError(
        upstreamConnectError(this.options.targetHost, this.options.targetPort, error),
      );
      this.kickLocal("Unable to reach the target server.");
      return;
    }

    this.reportError(upstreamConnectionError(error));
    this.kickLocal("The connection to the target server was interrupted.");
  }

  private kickLocal(message: string): void {
    if (this.ended) return;
    this.finishing = true;
    const packet = disconnectPacketForLocalState(this.localState, this.options.version, message);
    if (packet) {
      try {
        this.local.write(packet.name, packet.params);
      } catch {
        // If the disconnect itself cannot be encoded, closing the socket still ends the session.
      }
    }
    this.scheduleShutdown(180);
  }

  // ---------------------------------------------------------------------------
  // Local side (Minecraft client -> Cheese)

  private onLocalPacket(data: unknown, meta: PacketMetaLike, raw: Buffer): void {
    if (this.ended || this.finishing || this.transfer.forwarded) return;
    const state = toProtocolState(meta.state);
    if (this.transfer.inFlight && state !== "login") return;

    switch (state) {
      case "handshaking":
        this.onLocalHandshake(meta.name, data as HandshakePacket);
        break;
      case "status":
        this.routeLocalWhileConnecting(meta.name, state, data, raw);
        break;
      case "login":
        this.onLocalLoginPacket(meta.name, data, raw);
        break;
      case "configuration":
        this.onLocalConfigurationPacket(meta.name, data, raw);
        break;
      case "play":
        this.onLocalPlayPacket(meta.name, data, raw);
        break;
    }
  }

  private onLocalHandshake(name: string, handshake: HandshakePacket): void {
    if (name !== "set_protocol") {
      this.kickLocal("Unexpected handshake packet.");
      return;
    }

    const outcome = classifyLocalHandshake(handshake, this.options.version);
    if (outcome.kind === "reject") {
      if (outcome.setLoginState) this.setLocalState("login");
      this.kickLocal(outcome.message);
      return;
    }

    const resolvedHandshake: HandshakePacket = {
      ...handshake,
      protocolVersion: outcome.protocolVersion,
      nextState: outcome.nextState,
    };
    if (outcome.kind === "status") {
      this.statusMode = true;
      this.setLocalState("status");
      this.upstreamLink.start(1, resolvedHandshake);
      this.statusTimer = setTimeout(() => this.scheduleShutdown(10), 15_000);
      return;
    }

    this.setLocalState("login");
    this.upstreamLink.start(outcome.nextState, resolvedHandshake);
  }

  private setLocalState(state: ProtocolState): void {
    this.localState = state;
    setCodecState(this.local, state, this.options.version, "outgoing");
  }

  private setUpstreamState(state: ProtocolState): void {
    this.upstreamState = state;
    if (this.upstream) {
      setCodecState(this.upstream, state, this.options.version, "incoming");
    }
  }

  private routeLocalWhileConnecting(
    name: string,
    state: ProtocolState,
    data: unknown,
    raw: Buffer,
  ): void {
    if (!this.upstreamLink.isReady()) {
      this.upstreamLink.queueForUpstream({ name, state, data, raw: Buffer.from(raw) });
      return;
    }
    this.relay.forwardToUpstream(raw, state, name, data);
  }

  private onLocalLoginPacket(name: string, data: unknown, raw: Buffer): void {
    if (this.transfer.inFlight && name !== "login_acknowledged") return;

    if (name === "login_start") {
      this.gotLocalLoginStart = true;
      if (this.upstreamLink.isReady()) this.upstreamLink.sendLoginStart();
      return;
    }

    if (name === "login_acknowledged") {
      if (!this.awaitingLocalConfigAck) return;
      this.awaitingLocalConfigAck = false;
      this.setLocalState("configuration");
      this.flushBufferedConfiguration();
      this.transfer.deliverPending();
      return;
    }

    if (!this.upstreamLink.isReady()) {
      this.upstreamLink.queueForUpstream({
        name,
        state: "login",
        data,
        raw: Buffer.from(raw),
      });
      return;
    }

    if (this.upstreamState === "login") {
      this.relay.forwardToUpstream(raw, "login", name, data);
    }
  }

  private onLocalConfigurationPacket(name: string, _data: unknown, raw: Buffer): void {
    if (this.transfer.blocking) return;
    if (!this.upstream || this.upstreamState !== "configuration") return;

    if (name === "finish_configuration") {
      this.relay.forwardToUpstream(raw, "configuration", name, _data);
      this.setUpstreamState("play");
      this.setLocalState("play");
      return;
    }

    this.relay.forwardToUpstream(raw, "configuration", name, _data);
  }

  private onLocalPlayPacket(name: string, data: unknown, raw: Buffer): void {
    if (this.transfer.blocking) return;
    if (!this.upstream || this.upstreamState !== "play") return;

    if (name === "configuration_acknowledged" && this.pendingConfigReentry) {
      this.relay.forwardToUpstream(raw, "play", name, data);
      this.pendingConfigReentry = false;
      this.setUpstreamState("configuration");
      this.setLocalState("configuration");
      return;
    }

    const filter = this.options.filterLocalPlayPacket;
    if (filter) {
      let decision: LocalPlayPacketDecision = { action: "allow" };
      try {
        decision = filter({
          version: this.options.version,
          name,
          data,
          raw,
          timestamp: Date.now(),
        });
      } catch {
        // A failing filter must never break client packet forwarding.
      }
      if (decision.action === "drop") return;
    }

    const decision = this.chat.handleLocalPacket(name, data);
    if (decision.kind === "drop") return;
    if (decision.kind === "replace") {
      this.relay.forwardToUpstream(
        decision.raw,
        "play",
        decision.name,
        decision.params,
        proxyRewritten("chat_signing"),
      );
      return;
    }

    this.relay.forwardToUpstream(raw, "play", name, data);
  }

  // ---------------------------------------------------------------------------
  // Upstream side (Cheese -> target server)

  private onUpstreamPacket(data: unknown, meta: PacketMetaLike, raw: Buffer): void {
    if (this.ended || this.finishing) return;
    const state = toProtocolState(meta.state);

    switch (state) {
      case "status":
        this.onUpstreamStatusPacket(meta.name, data, raw);
        break;
      case "login":
        this.login.handlePacket(meta.name, data, raw);
        break;
      case "configuration":
        this.onUpstreamConfigurationPacket(meta.name, data, raw);
        break;
      case "play":
        this.onUpstreamPlayPacket(meta.name, data, raw);
        break;
    }
  }

  private onUpstreamStatusPacket(name: string, data: unknown, raw: Buffer): void {
    this.relay.forwardToLocal(raw, "status", name, data);
    if (name === "ping") {
      // Pong delivered; give the client a moment to close its side cleanly.
      if (this.statusTimer) clearTimeout(this.statusTimer);
      this.scheduleShutdown(200);
    }
  }

  private onUpstreamConfigurationPacket(name: string, data: unknown, raw: Buffer): void {
    if (name === "transfer") {
      this.transfer.begin("configuration", data, raw);
      return;
    }
    if (this.transfer.blocking) return;

    if (name === "disconnect") {
      if (this.localState === "configuration") {
        this.relay.forwardToLocal(raw, "configuration", name, data);
        this.scheduleShutdown(180);
      } else {
        this.kickLocal("The server closed the connection during configuration.");
      }
      return;
    }

    if (this.localState !== "configuration") {
      this.bufferedConfigPackets.push({
        name,
        state: "configuration",
        data,
        raw: Buffer.from(raw),
      });
      return;
    }

    this.relay.forwardToLocal(raw, "configuration", name, data);
  }

  private flushBufferedConfiguration(): void {
    const buffered = this.bufferedConfigPackets;
    this.bufferedConfigPackets = [];
    for (const packet of buffered) {
      this.relay.forwardToLocal(packet.raw, "configuration", packet.name, packet.data);
    }
  }

  private onUpstreamPlayPacket(name: string, data: unknown, raw: Buffer): void {
    if (name === "transfer") {
      this.transfer.begin("play", data, raw);
      return;
    }
    if (this.transfer.blocking) return;

    if (name === "start_configuration") {
      this.relay.forwardToLocal(raw, "play", name, data);
      this.pendingConfigReentry = true;
      return;
    }

    if (name === "kick_disconnect" || name === "disconnect") {
      this.relay.forwardToLocal(raw, "play", name, data);
      this.scheduleShutdown(180);
      return;
    }

    this.relay.forwardToLocal(raw, "play", name, data);
    if (name === "login") {
      // Vanilla opens its chat session when the play login packet arrives,
      // not while the connection is still finishing configuration.
      this.chat.sendSessionUpdateIfNeeded();
    }
    this.chat.handleUpstreamPacket(name, data);
  }
}

export function resolveOfflineIdentity(username: string): SessionIdentity {
  return {
    mode: "offline",
    username,
    uuid: offlineUuid(username),
  };
}
