import type { CustomPayloadDecoder } from "@shared/codecs";
import type { BotInfo } from "@shared/contracts/bots";
import type {
  ActionResult,
  AppError,
  AppPreferences,
  ConnectionSettings,
  PacketDirection,
  ProtocolState,
  ProxyState,
} from "@shared/contracts/models";
import { normalizeForgeFml } from "@shared/protocol/forge";
import { validateSettings } from "@shared/validation/validation";
import { AccountError, type AccountService, normalizeUuid } from "@/main/accounts/AccountService";
import { fail, ok } from "@/main/actionResult";
import { readSettingsShape } from "@/main/app/settings/settingsInput";
import type { TransferRequestBroker } from "@/main/app/transfer/transferRequests";
import type { Logger } from "@/main/logging/logger";
import type {
  LocalPlayPacketFilter,
  PacketGate,
  PacketInterceptor,
} from "@/main/proxy/controllers/proxySessionTypes";
import {
  ProxyBindError,
  ProxyServer,
  type ProxySessionSummary,
  type SessionStartInfo,
} from "@/main/proxy/ProxyServer";
import type { CaptureRecordInput, ResendResult, SessionIdentity } from "@/main/proxy/ProxySession";
import { resolveTargetEndpoint, type SrvResolver } from "@/main/proxy/targetResolver";
import type { SessionJoinClient } from "@/main/proxy/upstreamEncryption";

function stoppedState(): ProxyState {
  return { status: "stopped", sessionActive: false };
}

export interface ProxyLifecycleServiceOptions {
  now: () => number;
  allowedVersions: readonly string[];
  accountService: AccountService;
  transferRequests: TransferRequestBroker;
  getPreferences: () => AppPreferences;
  saveSettings: (settings: ConnectionSettings) => ConnectionSettings;
  resolveSrv?: SrvResolver;
  joinServerFactory: () => SessionJoinClient;
  capture: (record: CaptureRecordInput) => void;
  decodeCustomPayload: CustomPayloadDecoder;
  interceptPacket?: PacketInterceptor;
  gatePacket?: PacketGate;
  filterLocalPlayPacket?: LocalPlayPacketFilter;
  onSessionStarted: (session: SessionStartInfo) => void;
  onSessionEnded: () => void;
  onProxyError: (error: AppError) => void;
  /** Active Mineflayer bot info; a bot and a proxy session cannot share a window. */
  getActiveBot?: () => BotInfo | null;
  logger: Logger;
  emitProxyStateChanged: (proxy: ProxyState) => void;
}

/** Owns the running ProxyServer, its lifecycle state, start/stop orchestration, and resend routing. */
export class ProxyLifecycleService {
  private proxy: ProxyServer | null = null;
  private state: ProxyState = stoppedState();
  private starting = false;
  private startToken = 0;

  constructor(private readonly options: ProxyLifecycleServiceOptions) {}

  getState(): ProxyState {
    return structuredClone(this.state);
  }

  isListeningOrStarting(): boolean {
    return this.starting || this.state.status === "listening";
  }

  resend(
    state: ProtocolState,
    direction: PacketDirection,
    name: string,
    raw: Buffer,
  ): ResendResult | null {
    if (!this.proxy) return null;
    return this.proxy.resend(state, direction, name, raw);
  }

  getActiveSession(): ProxySessionSummary | null {
    return this.proxy?.getActiveSession() ?? null;
  }

  sendFromScript(
    direction: PacketDirection,
    state: ProtocolState | undefined,
    name: string,
    data: Record<string, unknown>,
    unsafe = false,
  ): { ok: true } | { ok: false; reason: string } {
    if (!this.proxy) return { ok: false, reason: "The proxy is not listening." };
    return this.proxy.sendFromScript(direction, state, name, data, unsafe);
  }

  sendSessionControl(
    direction: PacketDirection,
    name: string,
    data: Record<string, unknown>,
  ): { ok: true } | { ok: false; reason: string } {
    if (!this.proxy) return { ok: false, reason: "The proxy is not listening." };
    return this.proxy.sendSessionControl(direction, name, data);
  }

  sendSessionChat(text: string): { ok: true } | { ok: false; reason: string } {
    if (!this.proxy) return { ok: false, reason: "The proxy is not listening." };
    return this.proxy.sendSessionChat(text);
  }

  sendSessionClientInjection(
    name: string,
    data: Record<string, unknown>,
  ): { ok: true } | { ok: false; reason: string } {
    if (!this.proxy) return { ok: false, reason: "The proxy is not listening." };
    return this.proxy.sendSessionClientInjection(name, data);
  }

  sendSessionRaw(raw: Buffer): { ok: true } | { ok: false; reason: string } {
    if (!this.proxy) return { ok: false, reason: "The proxy is not listening." };
    return this.proxy.sendSessionRaw(raw);
  }

  private startCancelled(): ActionResult<{ proxy: ProxyState }> {
    return fail(
      "start_cancelled",
      "Start cancelled",
      "Listening was stopped before the proxy finished starting.",
    );
  }

  private startFailed(error: unknown): ActionResult<{ proxy: ProxyState }> {
    const context = error instanceof Error ? error.message : String(error);
    this.options.logger.emit({
      kind: "error",
      timestamp: this.options.now(),
      code: "start_failed",
      title: "Could not start listening",
      message: "Cheese could not start the local proxy.",
      ...(context ? { context } : {}),
    });
    return fail(
      "start_failed",
      "Could not start listening",
      "Cheese could not start the local proxy.",
      "Try again, or check the application logs for details.",
      context,
    );
  }

  private updateSessionActive(sessionActive: boolean): void {
    if (this.state.status !== "listening" || this.state.sessionActive === sessionActive) return;
    this.state = { ...this.state, sessionActive };
    this.options.emitProxyStateChanged(this.getState());
  }

  async startListening(input: unknown): Promise<ActionResult<{ proxy: ProxyState }>> {
    if (this.proxy || this.state.status === "listening" || this.starting) {
      return fail(
        "already_listening",
        "Already listening",
        "Cheese is already listening. Stop listening before starting again.",
      );
    }

    const activeBot = this.options.getActiveBot?.();
    if (activeBot) {
      return fail(
        "session_active",
        "A bot session is already active",
        `Cheese handles one Minecraft session per window. The bot (${activeBot.username}) is still connected.`,
        "Disconnect the bot with disconnect_bot, then start listening.",
      );
    }

    const parsed = readSettingsShape(input);
    if (!parsed) {
      return fail("invalid_settings", "Invalid settings", "The connection settings are malformed.");
    }

    const normalized: ConnectionSettings = {
      ...parsed,
      targetHost: parsed.targetHost.trim(),
      listenHost: parsed.listenHost.trim(),
      spoofHost: parsed.spoofHost.trim(),
      spoofUuid: parsed.spoofUuid.trim() ? normalizeUuid(parsed.spoofUuid) : "",
      forgeFml: normalizeForgeFml(parsed.forgeFml),
    };

    const errors = validateSettings(
      normalized,
      this.options.accountService.list(),
      this.options.allowedVersions,
    );
    const firstError = Object.values(errors).find(Boolean);
    if (firstError) {
      return fail("validation_failed", "Check the connection settings", firstError);
    }

    const account = this.options.accountService
      .list()
      .find((candidate) => candidate.id === normalized.selectedAccountId);
    if (!account) {
      return fail(
        "validation_failed",
        "No account selected",
        "Select a Minecraft account before starting.",
      );
    }

    this.starting = true;
    const startToken = ++this.startToken;
    try {
      let identity: SessionIdentity;
      try {
        identity = await this.options.accountService.resolveSession(account);
      } catch (error) {
        if (error instanceof AccountError) {
          return fail(
            error.code,
            "Minecraft account unavailable",
            error.message,
            error.code === "microsoft_sign_in_expired"
              ? "Add the Microsoft account again, then start listening."
              : "Check the account and try again.",
          );
        }
        return this.startFailed(error);
      }
      if (startToken !== this.startToken) return this.startCancelled();

      this.options.saveSettings(normalized);

      const resolvedTarget = await resolveTargetEndpoint(
        {
          targetHost: normalized.targetHost,
          targetPort: normalized.targetPort,
        },
        this.options.resolveSrv,
      );
      if (startToken !== this.startToken) return this.startCancelled();

      const joinServer =
        identity.mode === "microsoft" ? this.options.joinServerFactory() : undefined;

      const proxy = new ProxyServer({
        host: normalized.listenHost,
        port: normalized.listenPort,
        version: normalized.version,
        targetHost: resolvedTarget.host,
        targetPort: resolvedTarget.port,
        spoofHost: normalized.spoofHost || undefined,
        spoofUuid: normalized.spoofUuid || undefined,
        forgeFml: normalized.forgeFml || undefined,
        identity,
        chatSigning: this.options.getPreferences().chatSigning !== "off",
        capture: (record) => this.options.capture(record),
        decodeCustomPayload: (input) => this.options.decodeCustomPayload(input),
        interceptPacket: this.options.interceptPacket,
        gatePacket: this.options.gatePacket,
        filterLocalPlayPacket: this.options.filterLocalPlayPacket,
        joinServer,
        authorizeTransfer: (details) =>
          this.options.transferRequests.authorize(
            details,
            this.options.getPreferences().transferRedirects,
          ),
        onSessionStarted: (session) => this.options.onSessionStarted(session),
        onSessionEnded: () => this.options.onSessionEnded(),
        onError: (error) => this.options.onProxyError(error),
        onSessionActiveChanged: (active) => this.updateSessionActive(active),
      });

      let bound: { host: string; port: number };
      try {
        bound = await proxy.start();
      } catch (error) {
        if (error instanceof ProxyBindError) {
          return fail(
            error.code,
            "Could not start listening",
            error.message,
            error.code === "port_in_use"
              ? "Choose a different listen port or close the application using it."
              : "Choose a different listen port (for example 25566) or close the application using it.",
          );
        }
        return this.startFailed(error);
      }
      if (startToken !== this.startToken) {
        try {
          await proxy.stop();
        } catch {
          // The start was cancelled while binding; the listener is already closing.
        }
        return this.startCancelled();
      }

      this.proxy = proxy;
      this.state = {
        status: "listening",
        listen: bound,
        target: { host: resolvedTarget.host, port: resolvedTarget.port },
        version: normalized.version,
        account: { id: account.id, username: account.username, mode: account.mode },
        sessionActive: proxy.sessionActive,
        startedAt: this.options.now(),
      };
      this.options.logger.emit({
        kind: "proxy_start",
        timestamp: this.options.now(),
        version: normalized.version,
        listenHost: bound.host,
        listenPort: bound.port,
        targetHost: resolvedTarget.host,
        targetPort: resolvedTarget.port,
      });
      this.options.emitProxyStateChanged(this.getState());
      return ok({ proxy: this.getState() });
    } catch (error) {
      return this.startFailed(error);
    } finally {
      this.starting = false;
    }
  }

  async stopListening(): Promise<ActionResult<{ proxy: ProxyState }>> {
    this.startToken += 1;
    if (!this.proxy) {
      this.options.transferRequests.cancelAll();
      this.state = stoppedState();
      return ok({ proxy: this.getState() });
    }

    const proxy = this.proxy;
    const previousState = this.state;
    this.proxy = null;
    try {
      await proxy.stop();
    } catch {
      // Closing the listener is best-effort; the state must still return to stopped.
    }
    this.options.transferRequests.cancelAll();
    this.state = stoppedState();
    this.options.logger.emit({
      kind: "proxy_stop",
      timestamp: this.options.now(),
      ...(previousState.version ? { version: previousState.version } : {}),
      ...(previousState.listen
        ? {
            listenHost: previousState.listen.host,
            listenPort: previousState.listen.port,
          }
        : {}),
      ...(previousState.target
        ? {
            targetHost: previousState.target.host,
            targetPort: previousState.target.port,
          }
        : {}),
    });
    await this.options.logger.flush();
    this.options.emitProxyStateChanged(this.getState());
    return ok({ proxy: this.getState() });
  }
}
