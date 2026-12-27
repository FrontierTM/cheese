import type { AddressInfo } from "node:net";
import { createServer, type Server, type Socket } from "node:net";
import type { CustomPayloadDecoder } from "@shared/codecs";
import type { AppError, PacketDirection, ProtocolState } from "@shared/contracts/models";
import type { PacketInterceptor } from "./controllers/proxySessionTypes";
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
  sessionId: number;
  version: string;
  targetHost: string;
  targetPort: number;
}

/** Active session facts exposed to scripts through `cheese.sessions()`. */
export interface ProxySessionSummary {
  sessionId: number;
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

  authorizeTransfer?(request: TransferAuthorizationDetails): Promise<TransferVerdict>;

  onSessionStarted?(session: SessionStartInfo): void;

  onSessionEnded?(sessionId: number): void;

  onError(error: AppError): void;

  onSessionsChanged?(activeSessions: number): void;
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

let nextSessionSequence = 1;

/** Allocate a process-wide, never-reused session id (live and imported sessions). */
export function allocateSessionId(): number {
  return nextSessionSequence++;
}

export class ProxyServer {
  private readonly options: ProxyServerOptions;
  private server?: Server;
  private readonly sessions = new Map<number, ProxySession>();
  private readonly sessionSummaries = new Map<number, ProxySessionSummary>();
  private readonly redirects = new Map<number, RedirectEntry>();
  private closing = false;

  constructor(options: ProxyServerOptions) {
    this.options = options;
  }

  get activeSessions(): number {
    return this.sessions.size;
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

    if (!server) {
      this.closing = false;
      return;
    }

    for (const session of [...this.sessions.values()]) {
      session.close();
    }
    this.sessions.clear();
    this.sessionSummaries.clear();
    this.notifySessionCount();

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
    sessionId: number,
    state: ProtocolState,
    direction: PacketDirection,
    name: string,
    raw: Buffer,
  ): { ok: true } | { ok: false; reason: string } {
    const session = this.sessions.get(sessionId);
    if (!session?.isAlive) {
      return { ok: false, reason: "The session for this packet is no longer active." };
    }
    return session.resend(state, direction, name, raw);
  }

  /** Summary of active proxied sessions, oldest first. */
  listSessions(): ProxySessionSummary[] {
    return [...this.sessionSummaries.values()].sort(
      (left, right) => left.sessionId - right.sessionId,
    );
  }

  /** Send a script-generated packet through one live session. */
  sendFromScript(
    sessionId: number,
    direction: PacketDirection,
    state: ProtocolState | undefined,
    name: string,
    data: Record<string, unknown>,
  ): { ok: true; sessionId: number } | { ok: false; reason: string } {
    const session = this.sessions.get(sessionId);
    if (!session?.isAlive) return { ok: false, reason: `Session ${sessionId} is not active.` };
    const result = session.sendGenerated(direction, state, name, data);
    if (!result.ok) return result;
    return { ok: true, sessionId };
  }

  private accept(socket: Socket, redirect?: RedirectEndpoint): void {
    if (this.closing) {
      socket.destroy();
      return;
    }

    const sessionId = allocateSessionId();
    const targetHost = redirect?.host ?? this.options.targetHost;
    const targetPort = redirect?.port ?? this.options.targetPort;
    const session = new ProxySession(socket, {
      sessionId,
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
      authorizeTransfer: this.options.authorizeTransfer,
      createTransferRedirect: (targetHost, targetPort, localAddress) =>
        this.createTransferRedirect(targetHost, targetPort, localAddress),
      onError: (error) => this.options.onError(error),
      onEnd: () => {
        if (this.sessions.delete(sessionId)) {
          this.sessionSummaries.delete(sessionId);
          this.options.onSessionEnded?.(sessionId);
          this.notifySessionCount();
        }
      },
    });
    this.sessions.set(sessionId, session);
    this.sessionSummaries.set(sessionId, {
      sessionId,
      version: this.options.version,
      targetHost,
      targetPort,
      startedAt: Date.now(),
    });
    this.options.onSessionStarted?.({
      sessionId,
      version: this.options.version,
      targetHost,
      targetPort,
    });
    this.notifySessionCount();
  }

  /**
   * Opens a short-lived local listener for one approved transfer. The port is
   * a one-time token: when the client reconnects there, the next ProxySession
   * targets the server's requested host/port instead of the configured target.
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

  private notifySessionCount(): void {
    this.options.onSessionsChanged?.(this.sessions.size);
  }
}
