import type { AddressInfo } from "node:net";
import { createServer, type Server, type Socket } from "node:net";
import type { CustomPayloadDecoder } from "@shared/codecs";
import type { AppError, PacketDirection, ProtocolState } from "@shared/contracts/models";
import type {
  LocalPlayPacketFilter,
  PacketGate,
  PacketInterceptor,
} from "./controllers/proxySessionTypes";
import {
  type CaptureRecordInput,
  ProxySession,
  type RedirectEndpoint,
  type SessionIdentity,
  type TransferAuthorizationDetails,
  type TransferVerdict,
} from "./ProxySession";
import type { SessionJoinClient } from "./upstreamEncryption";

export interface SessionStartInfo {
  version: string;
  username?: string;
  targetHost: string;
  targetPort: number;
}

/** Active session facts exposed to scripts through `cheese.session()`. */
export interface ProxySessionSummary {
  version: string;
  targetHost: string;
  targetPort: number;
  startedAt: number;
}

export interface ProxyServerOptions {
  host: string;
  port: number;
  version: string;
  targetHost: string;
  targetPort: number;
  spoofHost?: string;
  spoofUuid?: string;
  forgeFml?: string;
  chatSigning?: boolean;
  identity: SessionIdentity;

  capture(record: CaptureRecordInput): void;

  /** Optional payload codec resolver; built-in codecs are used when omitted. */
  decodeCustomPayload?: CustomPayloadDecoder;
  joinServer?: SessionJoinClient;

  /** Optional script packet interceptor applied to every relayed packet. */
  interceptPacket?: PacketInterceptor;

  /** Optional interrupt gate that can hold relayed packets in FIFO order. */
  gatePacket?: PacketGate;

  /** Optional filter that suppresses conflicting client movement/look packets. */
  filterLocalPlayPacket?: LocalPlayPacketFilter;

  authorizeTransfer?(request: TransferAuthorizationDetails): Promise<TransferVerdict>;

  onSessionStarted?(session: SessionStartInfo): void;

  onSessionEnded?(): void;

  onSessionActiveChanged?(active: boolean): void;

  onError(error: AppError): void;
}

const TRANSFER_REDIRECT_TTL_MS = 30_000;

interface RedirectEntry {
  server: Server;
  targetHost: string;
  targetPort: number;
  port?: number;
  timer?: ReturnType<typeof setTimeout>;
}

function normalizeHostAddress(address: string | undefined): string | undefined {
  if (!address) return undefined;
  const trimmed = address.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith("::ffff:")) return trimmed.slice("::ffff:".length);
  return trimmed;
}

function isWildcardHost(host: string): boolean {
  return host === "0.0.0.0" || host === "::" || host === "::0";
}

function chooseRedirectHost(localAddress: string | undefined, listenHost: string): string {
  const local = normalizeHostAddress(localAddress);
  if (local && !isWildcardHost(local)) return local;
  const configured = listenHost.trim();
  if (configured && !isWildcardHost(configured)) return configured;
  return "127.0.0.1";
}

export interface BoundAddress {
  host: string;
  port: number;
}

export class ProxyBindError extends Error {
  constructor(
    readonly code: "port_in_use" | "permission_denied" | "bind_failed",
    message: string,
  ) {
    super(message);
    this.name = "ProxyBindError";
  }
}

const ACTIVE_SESSION_ERROR: AppError = {
  code: "session_active",
  title: "A session is already active",
  message: "Cheese handles one Minecraft session per window.",
  hint: "Close the current Minecraft connection or stop listening before connecting another client.",
};

export class ProxyServer {
  private readonly options: ProxyServerOptions;
  private server?: Server;
  private session: ProxySession | null = null;
  private sessionSummary: ProxySessionSummary | null = null;
  private readonly redirects = new Map<number, RedirectEntry>();
  private closing = false;

  constructor(options: ProxyServerOptions) {
    this.options = options;
  }

  get sessionActive(): boolean {
    return this.session !== null;
  }

  start(): Promise<BoundAddress> {
    return new Promise((resolve, reject) => {
      if (this.server) {
        reject(new ProxyBindError("bind_failed", "The proxy is already running."));
        return;
      }

      const server = createServer((socket) => this.accept(socket));
      this.server = server;
      const onListenError = (error: NodeJS.ErrnoException) => {
        if (this.server === server) this.server = undefined;
        if (error.code === "EADDRINUSE") {
          reject(
            new ProxyBindError(
              "port_in_use",
              `Port ${this.options.port} on ${this.options.host} is already in use.`,
            ),
          );
        } else if (error.code === "EACCES") {
          reject(
            new ProxyBindError(
              "permission_denied",
              `Cheese cannot listen on ${this.options.host}:${this.options.port}. The port may already be in use, reserved by Windows, or require elevated permissions.`,
            ),
          );
        } else {
          reject(new ProxyBindError("bind_failed", error.message));
        }
      };
      server.once("error", onListenError);
      server.listen(this.options.port, this.options.host, () => {
        // Bind failures are handled by the one-time listener above. Once the
        // listener is live, only the runtime handler should remain attached.
        server.off("error", onListenError);
        server.on("error", (error) => {
          if (this.closing) return;
          this.options.onError({
            code: "listener_error",
            title: "Proxy listener error",
            message: "The local proxy listener stopped unexpectedly.",
            hint: "Stop listening and start again. Check whether another application is using the port.",
            context: error.message,
          });
        });
        const address = server.address() as AddressInfo | null;
        resolve({
          host: this.options.host,
          port: address?.port ?? this.options.port,
        });
      });
    });
  }

  async stop(): Promise<void> {
    this.closing = true;
    this.disposeAllRedirects();

    const server = this.server;
    this.server = undefined;

    if (this.session) this.session.close();
    this.session = null;
    this.sessionSummary = null;

    if (!server) {
      this.closing = false;
      return;
    }

    try {
      await new Promise<void>((resolve) => {
        try {
          server.close(() => resolve());
        } catch {
          resolve();
        }
      });
    } finally {
      this.closing = false;
    }
  }

  resend(
    state: ProtocolState,
    direction: PacketDirection,
    name: string,
    raw: Buffer,
  ): { ok: true } | { ok: false; reason: string } {
    const session = this.session;
    if (!session?.isAlive) {
      return { ok: false, reason: "The session for this packet is no longer active." };
    }
    return session.resend(state, direction, name, raw);
  }

  /** Summary of the active proxied session, or null when none is connected. */
  getActiveSession(): ProxySessionSummary | null {
    return this.sessionSummary ? { ...this.sessionSummary } : null;
  }

  /** Send a script-generated packet through the active session. */
  sendFromScript(
    direction: PacketDirection,
    state: ProtocolState | undefined,
    name: string,
    data: Record<string, unknown>,
    unsafe = false,
  ): { ok: true } | { ok: false; reason: string } {
    const session = this.session;
    if (!session?.isAlive) {
      return { ok: false, reason: "No active proxy session. Connect a Minecraft client first." };
    }
    const result = session.sendGenerated(direction, state, name, data, "script_sent", unsafe);
    if (!result.ok) return result;
    return { ok: true };
  }

  /** Send a session-control play packet through the active session. */
  sendSessionControl(
    direction: PacketDirection,
    name: string,
    data: Record<string, unknown>,
  ): { ok: true } | { ok: false; reason: string } {
    const session = this.session;
    if (!session?.isAlive) {
      return { ok: false, reason: "No active proxy session. Connect a Minecraft client first." };
    }
    return session.sendSessionControl(direction, name, data);
  }

  /** Inject a validated synthetic clientbound play packet into the local client. */
  sendSessionClientInjection(
    name: string,
    data: Record<string, unknown>,
  ): { ok: true } | { ok: false; reason: string } {
    const session = this.session;
    if (!session?.isAlive) {
      return { ok: false, reason: "No active proxy session. Connect a Minecraft client first." };
    }
    return session.sendSessionClientInjection(name, data);
  }

  /** Write raw payload bytes directly to the active proxied session's upstream server. */
  sendSessionRaw(raw: Buffer): { ok: true } | { ok: false; reason: string } {
    const session = this.session;
    if (!session?.isAlive) {
      return { ok: false, reason: "No active proxy session. Connect a Minecraft client first." };
    }
    return session.sendSessionRaw(raw);
  }

  /** Send a chat message or command as the active proxied session's player. */
  sendSessionChat(text: string): { ok: true } | { ok: false; reason: string } {
    const session = this.session;
    if (!session?.isAlive) {
      return { ok: false, reason: "No active proxy session. Connect a Minecraft client first." };
    }
    return session.sendSessionChat(text);
  }

  private accept(socket: Socket, redirect?: RedirectEndpoint): void {
    if (this.closing) {
      socket.destroy();
      return;
    }

    if (this.session) {
      if (!redirect) {
        socket.destroy();
        this.options.onError(ACTIVE_SESSION_ERROR);
        return;
      }
      // A transfer redirect replaces the outgoing session with the reconnected client.
      this.session.close();
    }

    const targetHost = redirect?.host ?? this.options.targetHost;
    const targetPort = redirect?.port ?? this.options.targetPort;
    const session = new ProxySession(socket, {
      version: this.options.version,
      targetHost,
      targetPort,
      spoofHost: this.options.spoofHost,
      spoofUuid: this.options.spoofUuid,
      forgeFml: this.options.forgeFml,
      chatSigning: this.options.chatSigning,
      identity: this.options.identity,
      capture: this.options.capture,
      decodeCustomPayload: this.options.decodeCustomPayload,
      joinServer: this.options.joinServer,
      interceptPacket: this.options.interceptPacket,
      gatePacket: this.options.gatePacket,
      filterLocalPlayPacket: this.options.filterLocalPlayPacket,
      authorizeTransfer: this.options.authorizeTransfer,
      createTransferRedirect: (host, port, localAddress) =>
        this.createTransferRedirect(host, port, localAddress),
      onError: (error) => this.options.onError(error),
      onEnd: () => this.finishSession(session),
    });
    this.session = session;
    this.sessionSummary = {
      version: this.options.version,
      targetHost,
      targetPort,
      startedAt: Date.now(),
    };
    this.notifySessionActive();
    this.options.onSessionStarted?.({
      version: this.options.version,
      username: this.options.identity.username,
      targetHost,
      targetPort,
    });
  }

  private finishSession(session: ProxySession): void {
    if (this.session !== session) return;
    this.session = null;
    this.sessionSummary = null;
    this.notifySessionActive();
    this.options.onSessionEnded?.();
  }

  /**
   * Opens a short-lived local listener for one approved transfer. The port is
   * a one-time token: when the client reconnects there, the active session is
   * replaced by one targeting the server's requested host/port.
   */
  private createTransferRedirect(
    targetHost: string,
    targetPort: number,
    localAddress: string | undefined,
  ): Promise<RedirectEndpoint | null> {
    return new Promise((resolve) => {
      if (this.closing || !this.server) {
        resolve(null);
        return;
      }

      const advertisedHost = chooseRedirectHost(localAddress, this.options.host);
      const entry: RedirectEntry = {
        server: undefined as unknown as Server,
        targetHost,
        targetPort,
      };
      let settled = false;
      const finish = (value: RedirectEndpoint | null) => {
        if (settled) return;
        settled = true;
        resolve(value);
      };

      const redirectServer = createServer((socket) => this.consumeRedirect(entry, socket));
      entry.server = redirectServer;
      redirectServer.on("error", () => {
        if (entry.port !== undefined) this.disposeRedirect(entry.port);
        finish(null);
      });
      redirectServer.listen(0, advertisedHost, () => {
        if (this.closing || !this.server) {
          try {
            redirectServer.close();
          } catch {
            // The proxy stopped while this temporary listener was binding.
          }
          finish(null);
          return;
        }
        const address = redirectServer.address() as AddressInfo | null;
        const port = address?.port;
        if (!port) {
          try {
            redirectServer.close();
          } catch {
            // The listener never became usable.
          }
          finish(null);
          return;
        }
        entry.port = port;
        entry.timer = setTimeout(() => {
          if (entry.port !== undefined) this.disposeRedirect(entry.port);
        }, TRANSFER_REDIRECT_TTL_MS);
        entry.timer.unref?.();
        this.redirects.set(port, entry);
        finish({ host: advertisedHost, port });
      });
    });
  }

  private consumeRedirect(entry: RedirectEntry, socket: Socket): void {
    const port = entry.port;
    if (port === undefined || this.redirects.get(port) !== entry) {
      socket.destroy();
      return;
    }
    this.disposeRedirect(port);
    this.accept(socket, { host: entry.targetHost, port: entry.targetPort });
  }

  private disposeRedirect(port: number): void {
    const entry = this.redirects.get(port);
    if (!entry) return;
    this.redirects.delete(port);
    if (entry.timer) clearTimeout(entry.timer);
    try {
      entry.server.close();
    } catch {
      // The temporary listener may already be closed.
    }
  }

  private disposeAllRedirects(): void {
    for (const port of [...this.redirects.keys()]) {
      this.disposeRedirect(port);
    }
  }

  private notifySessionActive(): void {
    this.options.onSessionActiveChanged?.(this.session !== null);
  }
}
