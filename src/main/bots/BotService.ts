import { join } from "node:path";
import type { Account } from "@shared/contracts/models";
import { isValidUsername } from "@shared/validation/validation";
import { BotRenderer, type RenderSessionData } from "./BotRenderer";
import { BotSession } from "./BotSession";
import { collectNearbyEntities, describeBotLifecycle, serializeWindow } from "./botState";
import {
  BOT_DEFAULT_VIEW_DISTANCE,
  MINECRAFT_BOT_DEFAULT_VERSION,
  MINECRAFT_BOT_MAX_ACTIVE,
  MINECRAFT_BOT_MAX_SESSIONS,
} from "./constants";
import { BotError } from "./errors";
import type {
  BotAuthMode,
  BotControlName,
  BotFactory,
  BotInfo,
  BotLifecycleState,
  BotLookInput,
  BotServiceSnapshot,
  BotSnapshot,
  BotWindowSnapshot,
  InstallAssetsResult,
  LaunchBotInput,
  MineflayerBot,
  PanoramaInput,
  PanoramaResult,
  RenderInfo,
  ScreenshotInput,
  ScreenshotResult,
} from "./types";

type MineflayerModule = typeof import("mineflayer");

let mineflayerPromise: Promise<MineflayerModule> | null = null;

async function loadMineflayer(): Promise<MineflayerModule> {
  if (!mineflayerPromise) {
    mineflayerPromise = import("mineflayer").then((imported) => {
      const withDefault = imported as unknown as { default?: MineflayerModule };
      return (withDefault.default?.createBot ? withDefault.default : imported) as MineflayerModule;
    });
  }
  return mineflayerPromise;
}

export interface BotServiceOptions {
  dataDir: string;
  downloadsDir: string;
  now?: () => number;
  getAccounts: () => Account[];
  getSelectedAccountId: () => string | null;
  getPreferredVersion: () => string | undefined;
  botFactory?: BotFactory;
  bedrockSamplesPath?: string | null;
}

export interface LaunchBotResult {
  info: BotInfo;
  timedOut: boolean;
  warning: string | null;
}

function isActiveState(state: BotLifecycleState): boolean {
  return state === "connecting" || state === "spawning" || state === "ready";
}

function describeLaunchFailure(info: BotInfo): BotError {
  const message = info.error ?? "The bot disconnected before it spawned.";
  return new BotError(
    "bot_launch_failed",
    "Could not launch bot",
    `Bot ${info.id} (${info.username}) ${info.kicked ? "was kicked" : "failed to spawn"}: ${message}`,
    "Check the host, port, version, account mode, and server whitelist, then launch again.",
    {
      botId: info.id,
      state: info.state,
      kicked: info.kicked,
      error: info.error,
    },
  );
}

export class BotService {
  private readonly sessions = new Map<string, BotSession>();
  private readonly renderer: BotRenderer;
  private readonly now: () => number;
  private nextId = 1;
  private disposed = false;

  constructor(private readonly options: BotServiceOptions) {
    this.now = options.now ?? (() => Date.now());
    this.renderer = new BotRenderer({
      dataDir: options.dataDir,
      downloadsDir: options.downloadsDir,
      now: this.now,
      bedrockSamplesPath: options.bedrockSamplesPath ?? null,
    });
  }

  private ensureUsable(): void {
    if (this.disposed) {
      throw new BotError(
        "bot_service_disposed",
        "Bot service is unavailable",
        "Cheese is shutting down.",
      );
    }
  }

  async getSupportedVersions(): Promise<string[]> {
    const mineflayer = await loadMineflayer();
    return [...mineflayer.testedVersions];
  }

  async getDefaultBotVersion(): Promise<string> {
    const supported = await this.getSupportedVersions();
    const preferred = this.options.getPreferredVersion();
    if (preferred && supported.includes(preferred)) return preferred;
    if (supported.includes(MINECRAFT_BOT_DEFAULT_VERSION)) return MINECRAFT_BOT_DEFAULT_VERSION;
    return supported[supported.length - 1] ?? MINECRAFT_BOT_DEFAULT_VERSION;
  }

  async getRenderInfo(): Promise<RenderInfo> {
    const supported = await this.getSupportedVersions();
    const defaultVersion = await this.getDefaultBotVersion();
    return this.renderer.getRenderInfo(supported, defaultVersion);
  }

  async installRenderAssets(): Promise<InstallAssetsResult> {
    this.ensureUsable();
    const result = await this.renderer.installAssets();
    for (const botId of this.sessions.keys()) this.renderer.releaseBot(botId);
    return result;
  }

  private countActive(): number {
    let active = 0;
    for (const session of this.sessions.values()) {
      if (isActiveState(session.getInfo().state)) active += 1;
    }
    return active;
  }

  private pruneSessions(): void {
    if (this.sessions.size <= MINECRAFT_BOT_MAX_SESSIONS) return;
    const terminal = [...this.sessions.values()]
      .filter((session) => session.isTerminal())
      .sort((left, right) => left.getInfo().createdAt - right.getInfo().createdAt);
    while (this.sessions.size > MINECRAFT_BOT_MAX_SESSIONS && terminal.length > 0) {
      const session = terminal.shift()!;
      this.sessions.delete(session.id);
      session.dispose();
    }
  }

  private nextBotId(): string {
    let id = `bot-${this.nextId}`;
    while (this.sessions.has(id)) {
      this.nextId += 1;
      id = `bot-${this.nextId}`;
    }
    this.nextId += 1;
    return id;
  }

  private resolveAccount(accountId: string | undefined): Account | null {
    if (!accountId) return null;
    const account = this.options.getAccounts().find((entry) => entry.id === accountId);
    if (!account) {
      throw new BotError(
        "account_not_found",
        "Account not found",
        `No saved account has id “${accountId}”.`,
        "Call list_accounts to see saved accounts, or pass username for an offline bot.",
      );
    }
    return account;
  }

  private resolveIdentity(input: LaunchBotInput): {
    auth: BotAuthMode;
    username: string;
    account: Account | null;
  } {
    const account = this.resolveAccount(input.accountId);
    if (account) {
      if (account.mode === "microsoft" && !account.authKey) {
        throw new BotError(
          "bot_auth_unavailable",
          "Microsoft sign-in expired",
          `The saved Microsoft account ${account.username} has no cached sign-in.`,
          "Sign in to that account again from Accounts, or launch an offline bot with username.",
        );
      }
      return { auth: account.mode, username: account.username, account };
    }
    const auth = input.auth ?? "offline";
    const trimmed = input.username?.trim() ?? "";
    if (!trimmed) {
      const selectedId = this.options.getSelectedAccountId();
      const selected = selectedId
        ? this.options.getAccounts().find((entry) => entry.id === selectedId)
        : undefined;
      if (selected?.mode === "offline" && !input.auth) {
        return { auth: "offline", username: selected.username, account: selected };
      }
      throw new BotError(
        "invalid_bot_username",
        "Username is required",
        auth === "microsoft"
          ? "Pass the Microsoft email address as username, or pass a saved accountId."
          : "Pass a username or a saved accountId to launch a bot.",
        "Offline usernames are 3–30 letters, numbers, or underscores.",
      );
    }
    if (auth === "offline" && !isValidUsername(trimmed)) {
      throw new BotError(
        "invalid_bot_username",
        "Invalid offline username",
        "Offline usernames must be 3–30 letters, numbers, or underscores.",
      );
    }
    return { auth, username: trimmed, account: null };
  }

  async launchBot(
    input: LaunchBotInput,
    waitOptions: { waitForSpawn?: boolean; spawnTimeoutMs?: number } = {},
  ): Promise<LaunchBotResult> {
    this.ensureUsable();
    const active = this.countActive();
    if (active >= MINECRAFT_BOT_MAX_ACTIVE) {
      throw new BotError(
        "too_many_bots",
        "Too many active bots",
        `Cheese already has ${active} active Mineflayer bots (limit ${MINECRAFT_BOT_MAX_ACTIVE}).`,
        "Call list_bots and disconnect one with disconnect_bot before launching another.",
      );
    }

    const host = input.host.trim();
    if (!host) {
      throw new BotError(
        "invalid_bot_host",
        "Host is required",
        "Pass the Minecraft server hostname or IP.",
      );
    }
    if (!Number.isInteger(input.port) || input.port < 1 || input.port > 65535) {
      throw new BotError(
        "invalid_bot_port",
        "Invalid port",
        "The server port must be between 1 and 65535.",
      );
    }
    const supported = await this.getSupportedVersions();
    const requestedVersion = input.version?.trim() || (await this.getDefaultBotVersion());
    if (!supported.includes(requestedVersion)) {
      throw new BotError(
        "unsupported_bot_version",
        "Unsupported bot version",
        `Mineflayer ${requestedVersion} is not supported by this Cheese build.`,
        `Supported bot versions: ${supported.join(", ")}.`,
        { supportedVersions: supported },
      );
    }
    const identity = this.resolveIdentity(input);
    const viewDistance = input.viewDistance ?? BOT_DEFAULT_VIEW_DISTANCE;
    if (!Number.isInteger(viewDistance) || viewDistance < 2 || viewDistance > 8) {
      throw new BotError(
        "invalid_view_distance",
        "Invalid view distance",
        "Render view distance must be an integer from 2 to 8 chunks.",
      );
    }

    let authPrompt: BotInfo["authPrompt"] = null;
    const pendingSession: { current: BotSession | null } = { current: null };
    const botOptions: Record<string, unknown> = {
      host,
      port: input.port,
      username: identity.username,
      auth: identity.auth === "microsoft" ? "microsoft" : "offline",
      version: requestedVersion,
      viewDistance,
      hideErrors: true,
      logErrors: false,
      checkTimeoutInterval: 30_000,
    };
    if (identity.auth === "microsoft") {
      if (identity.account?.authKey) {
        // Cheese's Accounts page stores auth caches as <authKey>/<hash(authKey)>_*,
        // which matches PrismarineAuth(authKey, authRoot/<authKey>).
        botOptions.username = identity.account.authKey;
        botOptions.profilesFolder = join(
          this.options.dataDir,
          "microsoft-auth",
          identity.account.authKey,
        );
      } else {
        botOptions.profilesFolder = join(this.options.dataDir, "bot-rendering", "msa-cache");
      }
      botOptions.onMsaCode = (code: Record<string, unknown>) => {
        authPrompt = {
          userCode: String(code.userCode ?? code.user_code ?? ""),
          verificationUri: String(code.verificationUri ?? code.verification_uri ?? ""),
          expiresInSeconds: Math.max(0, Number(code.expiresInSeconds ?? code.expires_in ?? 0)),
        };
        pendingSession.current?.setAuthPrompt(authPrompt);
      };
    }

    const factory: BotFactory =
      this.options.botFactory ?? ((await loadMineflayer()).createBot as unknown as BotFactory);
    let bot: MineflayerBot;
    try {
      bot = factory(botOptions);
    } catch (error) {
      throw new BotError(
        "bot_launch_failed",
        "Could not launch bot",
        error instanceof Error ? error.message : String(error),
      );
    }

    const id = this.nextBotId();
    const session = new BotSession({
      id,
      label: input.label?.trim() || null,
      host,
      port: input.port,
      username: identity.username,
      auth: identity.auth,
      requestedVersion,
      viewDistance,
      bot,
      now: this.now,
    });
    pendingSession.current = session;
    if (authPrompt) session.setAuthPrompt(authPrompt);
    session.on("closed", () => {
      this.renderer.releaseBot(id);
    });
    this.sessions.set(id, session);
    this.pruneSessions();

    let timedOut = false;
    let warning: string | null = null;
    let info: BotInfo;
    if (waitOptions.waitForSpawn === false) {
      info = session.getInfo();
    } else {
      const timeoutMs = Math.max(500, waitOptions.spawnTimeoutMs ?? 15_000);
      info = await session.waitForReady(timeoutMs);
      if (isActiveState(info.state) && info.state !== "ready") {
        timedOut = true;
        warning = info.authPrompt
          ? `Microsoft sign-in is waiting. Open ${info.authPrompt.verificationUri} and enter code ${info.authPrompt.userCode}, then call get_bot_state.`
          : `Bot ${id} is ${describeBotLifecycle(info.state)} after ${timeoutMs} ms and may still spawn. Call get_bot_state to check again.`;
      }
    }
    if (info.state === "error" || info.state === "disconnected") {
      throw describeLaunchFailure(info);
    }
    return { info: session.getInfo(), timedOut, warning };
  }

  snapshot(): BotServiceSnapshot {
    const bots = [...this.sessions.values()]
      .map((session) => this.withRenderWarnings(session))
      .sort((left, right) => left.createdAt - right.createdAt);
    return {
      total: bots.length,
      active: bots.filter((bot) => isActiveState(bot.state)).length,
      ready: bots.filter((bot) => bot.state === "ready").length,
      bots,
    };
  }

  private withRenderWarnings(session: BotSession): BotInfo {
    const info = session.getInfo();
    const summary = this.renderer.getSummary();
    const warnings = [...new Set([...info.warnings, ...summary.warnings])];
    session.setWarnings(warnings);
    info.warnings = warnings;
    return info;
  }

  private resolveSession(botId?: string): BotSession {
    if (botId) {
      const session = this.sessions.get(botId);
      if (!session) {
        throw new BotError(
          "bot_not_found",
          "Bot not found",
          `No bot with id “${botId}” exists.`,
          "Call list_bots to see launched bots, or omit id to use the most recent one.",
        );
      }
      return session;
    }
    const sessions = [...this.sessions.values()].sort(
      (left, right) => right.getInfo().createdAt - left.getInfo().createdAt,
    );
    const selected =
      sessions.find((session) => session.getInfo().state === "ready") ??
      sessions.find((session) => !session.isTerminal()) ??
      sessions[0];
    if (!selected) {
      throw new BotError(
        "bot_not_found",
        "No bots are running",
        "No Mineflayer bot has been launched in this Cheese session.",
        "Call launch_bot with host, port, and username or accountId first.",
      );
    }
    return selected;
  }

  private requireReadySession(botId?: string, action = "render"): BotSession {
    const session = this.resolveSession(botId);
    const info = session.getInfo();
    if (info.state !== "ready" || !info.spawned) {
      throw new BotError(
        "bot_not_ready",
        `Bot is not ready to ${action}`,
        `Bot ${info.id} is ${describeBotLifecycle(info.state)}${info.error ? `: ${info.error}` : "."}`,
        "Call get_bot_state to inspect the connection; wait for spawn or disconnect and launch again.",
        { botId: info.id, state: info.state, error: info.error },
      );
    }
    return session;
  }

  listBots(): BotServiceSnapshot {
    return this.snapshot();
  }

  getSnapshot(botId?: string): BotSnapshot {
    const session = this.resolveSession(botId);
    const info = this.withRenderWarnings(session);
    const summary = this.renderer.getSummary();
    return {
      bot: info,
      hud: session.getHudState(),
      nearbyEntities: info.state === "ready" ? collectNearbyEntities(session.bot) : [],
      controls: session.getControls(),
      render: summary,
    };
  }

  getHud(botId?: string) {
    const session = this.resolveSession(botId);
    return { botId: session.id, hud: session.getHudState() };
  }

  disconnectBot(botId?: string, reason?: string): { bot: BotInfo; remaining: number } {
    const session = this.resolveSession(botId);
    session.requestDisconnect(reason?.trim() || "Disconnected from Cheese MCP");
    this.renderer.releaseBot(session.id);
    const bot = session.getInfo();
    session.dispose();
    this.sessions.delete(session.id);
    return { bot, remaining: this.sessions.size };
  }

  chat(botId: string | undefined, message: string, whisperTo?: string) {
    const session = this.resolveSession(botId);
    const result = session.chat(message, whisperTo);
    return { botId: session.id, ...result };
  }

  async look(botId: string | undefined, input: BotLookInput) {
    const session = this.resolveSession(botId);
    const rotation = await session.look(input);
    return { botId: session.id, rotation };
  }

  setControl(
    botId: string | undefined,
    control: string,
    state: boolean,
    durationMs?: number,
  ): { botId: string; controls: BotControlName[] } {
    const session = this.resolveSession(botId);
    const controls = session.setControl(control, state, durationMs);
    return { botId: session.id, controls };
  }

  async clickSlot(
    botId: string | undefined,
    slot: number,
    mouseButton: number,
    mode: number,
  ): Promise<{
    botId: string;
    clicked: true;
    slot: number;
    mouseButton: number;
    mode: number;
    menu: BotWindowSnapshot | null;
  }> {
    const session = this.resolveSession(botId);
    await session.clickSlot(slot, mouseButton, mode);
    return {
      botId: session.id,
      clicked: true,
      slot,
      mouseButton,
      mode,
      menu: serializeWindow(session.bot.currentWindow),
    };
  }

  closeWindow(botId?: string): { botId: string; closed: boolean } {
    const session = this.resolveSession(botId);
    return { botId: session.id, closed: session.closeWindow() };
  }

  private renderDataFor(session: BotSession): RenderSessionData {
    const info = this.withRenderWarnings(session);
    return {
      botId: session.id,
      username: session.bot.username || info.username,
      bot: session.bot,
      hud: session.getHudState(),
      warnings: info.warnings,
    };
  }

  async captureScreenshot(
    botId: string | undefined,
    input: Omit<ScreenshotInput, "botId">,
  ): Promise<ScreenshotResult> {
    const session = this.requireReadySession(botId, "render a screenshot");
    const data = this.renderDataFor(session);
    const result = await this.renderer.renderScreenshot(data, {
      ...input,
      viewDistance: input.viewDistance ?? session.viewDistance,
    });
    session.setWarnings(result.warnings);
    return result;
  }

  async capturePanorama(
    botId: string | undefined,
    input: Omit<PanoramaInput, "botId">,
  ): Promise<PanoramaResult> {
    const session = this.requireReadySession(botId, "render a panorama");
    const data = this.renderDataFor(session);
    const result = await this.renderer.renderPanorama(data, {
      ...input,
      viewDistance: input.viewDistance ?? session.viewDistance,
    });
    session.setWarnings(result.warnings);
    return result;
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    for (const session of this.sessions.values()) {
      this.renderer.releaseBot(session.id);
      session.dispose();
    }
    this.sessions.clear();
    mineflayerPromise = null;
  }
}
