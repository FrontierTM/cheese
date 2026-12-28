import { join } from "node:path";
import {
  BOT_ACTIVITY_LIMIT,
  type BotActivityEntry,
  type BotActivityKind,
  type BotActivityStatus,
} from "@shared/contracts/bots";
import type { Account } from "@shared/contracts/models";
import { isValidUsername } from "@shared/validation/validation";
import { BotRenderer, type RenderSessionData } from "./BotRenderer";
import { BotSession } from "./BotSession";
import { collectNearbyEntities, describeBotLifecycle, serializeWindow } from "./botState";
import { BOT_DEFAULT_VIEW_DISTANCE, MINECRAFT_BOT_DEFAULT_VERSION } from "./constants";
import { BotError } from "./errors";
import type {
  BotAuthMode,
  BotControlName,
  BotFactory,
  BotFollowInput,
  BotInfo,
  BotLifecycleState,
  BotLookInput,
  BotServiceSnapshot,
  BotSnapshot,
  BotWalkInput,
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
  /** Fired whenever a bot changes state, acts, renders, or disconnects. */
  onChanged?: (snapshot: BotServiceSnapshot) => void;
}

export interface LaunchBotResult {
  info: BotInfo;
  timedOut: boolean;
  warning: string | null;
}

function isActiveState(state: BotLifecycleState): boolean {
  return state === "connecting" || state === "spawning" || state === "ready";
}

function previewMessage(text: string, limit = 78): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  return normalized.length > limit ? `${normalized.slice(0, limit - 3)}...` : normalized;
}

function formatCoordinate(value: number): string {
  return String(Math.round(value * 100) / 100);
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
  private session: BotSession | null = null;
  private lastBotState: BotLifecycleState | null = null;
  private readonly renderer: BotRenderer;
  private readonly now: () => number;
  private readonly recentActivity: BotActivityEntry[] = [];
  private activitySequence = 1;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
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

  private recordActivity(input: {
    botId: string;
    username: string;
    kind: BotActivityKind;
    message: string;
    status?: BotActivityStatus;
  }): void {
    this.recentActivity.unshift({
      id: this.activitySequence++,
      botId: input.botId,
      username: input.username,
      kind: input.kind,
      message: input.message.slice(0, 300),
      timestamp: this.now(),
      status: input.status ?? "ok",
    });
    if (this.recentActivity.length > BOT_ACTIVITY_LIMIT) {
      this.recentActivity.length = BOT_ACTIVITY_LIMIT;
    }
  }

  private notifyChanged(): void {
    if (this.disposed) return;
    this.options.onChanged?.(this.snapshot());
  }

  private hasActiveSession(): boolean {
    return this.session !== null && isActiveState(this.session.getInfo().state);
  }

  private ensureHeartbeat(): void {
    if (!this.options.onChanged || this.heartbeat) return;
    if (!this.hasActiveSession()) return;
    this.heartbeat = setInterval(() => {
      if (this.disposed || !this.hasActiveSession()) {
        this.stopHeartbeat();
        return;
      }
      // Keep live position, vitals, and ping fresh even without packet events.
      this.notifyChanged();
    }, 1000);
    this.heartbeat.unref?.();
  }

  private stopHeartbeat(): void {
    if (!this.heartbeat) return;
    clearInterval(this.heartbeat);
    this.heartbeat = null;
  }

  private handleSessionState(session: BotSession): void {
    if (this.session !== session) return;
    const info = session.getInfo();
    const previous = this.lastBotState;
    if (previous !== info.state) {
      this.lastBotState = info.state;
      const base = { botId: info.id, username: info.username };
      switch (info.state) {
        case "spawning":
          this.recordActivity({ ...base, kind: "state", message: "Logged in to the server" });
          break;
        case "ready":
          this.recordActivity({
            ...base,
            kind: "state",
            message: `Spawned on ${info.host}:${info.port} (Java ${info.version ?? info.requestedVersion})`,
          });
          break;
        case "error":
          this.recordActivity({
            ...base,
            kind: "error",
            status: "error",
            message: info.error ? `Error: ${info.error}` : "Bot entered an error state",
          });
          break;
        case "disconnected":
          this.recordActivity({
            ...base,
            kind: "disconnect",
            message: `Disconnected from ${info.host}:${info.port}`,
          });
          break;
        default:
          break;
      }
    }
    if (isActiveState(info.state)) this.ensureHeartbeat();
    else if (!this.hasActiveSession()) this.stopHeartbeat();
    this.notifyChanged();
  }

  private handleSessionNavigation(session: BotSession): void {
    if (this.session !== session) return;
    const navigation = session.getNavigationState();
    const base = { botId: session.id, username: session.getInfo().username };
    const goal = navigation.goal;
    if (navigation.status === "walking" && goal?.kind === "near") {
      this.recordActivity({
        ...base,
        kind: "action",
        message: `Walking to ${formatCoordinate(goal.x)}, ${formatCoordinate(goal.y)}, ${formatCoordinate(goal.z)} (within ${formatCoordinate(goal.range)} blocks)`,
      });
    } else if (navigation.status === "following" && goal?.kind === "follow") {
      this.recordActivity({
        ...base,
        kind: "action",
        message: `Following ${goal.username ?? `entity ${goal.entityId}`} (within ${formatCoordinate(goal.range)} blocks)`,
      });
    } else if (navigation.status === "arrived") {
      const destination =
        goal?.kind === "near"
          ? ` at ${formatCoordinate(goal.x)}, ${formatCoordinate(goal.y)}, ${formatCoordinate(goal.z)}`
          : "";
      this.recordActivity({
        ...base,
        kind: "state",
        message: `Arrived${destination}`,
      });
    } else if (navigation.status === "stopped") {
      this.recordActivity({
        ...base,
        kind: navigation.error ? "error" : "action",
        status: navigation.error ? "error" : "ok",
        message: navigation.error ? `Stopped: ${navigation.error}` : "Stopped walking",
      });
    } else if (navigation.status === "error") {
      this.recordActivity({
        ...base,
        kind: "error",
        status: "error",
        message: navigation.error ?? "Navigation failed",
      });
    } else {
      return;
    }
    this.notifyChanged();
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
    try {
      const result = await this.renderer.installAssets();
      if (this.session) this.renderer.releaseBot(this.session.id);
      this.recordActivity({
        botId: "mcp",
        username: "Cheese",
        kind: "action",
        message: result.alreadyPresent
          ? "Bot render assets already installed"
          : "Bot render assets installed",
      });
      this.notifyChanged();
      return result;
    } catch (error) {
      this.recordActivity({
        botId: "mcp",
        username: "Cheese",
        kind: "error",
        status: "error",
        message: `Install bot render assets failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      });
      this.notifyChanged();
      throw error;
    }
  }

  private nextBotId(): string {
    return `bot-${this.nextId++}`;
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
    if (this.session) {
      const current = this.session.getInfo();
      if (isActiveState(current.state)) {
        throw new BotError(
          "bot_already_running",
          "A bot is already running",
          `Only one Mineflayer bot is allowed per Cheese window. Bot ${current.id} (${current.username}) is ${describeBotLifecycle(current.state)}.`,
          "Call list_bots, disconnect the current bot with disconnect_bot, then launch another.",
          { botId: current.id, username: current.username, state: current.state },
        );
      }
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
    session.on("state", () => this.handleSessionState(session));
    session.on("hud", () => this.notifyChanged());
    session.on("navigation", () => this.handleSessionNavigation(session));
    if (authPrompt) session.setAuthPrompt(authPrompt);
    session.on("closed", () => {
      this.renderer.releaseBot(id);
    });
    const previousSession = this.session;
    this.session = session;
    this.lastBotState = "connecting";
    if (previousSession) {
      // Replace a retained terminal session; active sessions are rejected above.
      this.renderer.releaseBot(previousSession.id);
      previousSession.dispose();
    }
    this.recordActivity({
      botId: id,
      username: identity.username,
      kind: "launch",
      message: `Launched on ${host}:${input.port} as ${identity.username} (Java ${requestedVersion})${
        authPrompt ? " — waiting for Microsoft sign-in" : ""
      }`,
    });
    this.notifyChanged();
    this.ensureHeartbeat();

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
    const bots = this.session ? [this.withRenderWarnings(this.session)] : [];
    return {
      total: bots.length,
      active: bots.filter((bot) => isActiveState(bot.state)).length,
      ready: bots.filter((bot) => bot.state === "ready").length,
      bots,
      recentActivity: this.recentActivity.map((entry) => ({ ...entry })),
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
    if (this.session && (!botId || this.session.id === botId)) return this.session;
    if (botId) {
      throw new BotError(
        "bot_not_found",
        "Bot not found",
        `No bot with id “${botId}” exists.`,
        "Call list_bots to see the current bot, or omit id to use it.",
      );
    }
    throw new BotError(
      "bot_not_found",
      "No bot is running",
      "No Mineflayer bot has been launched in this Cheese window.",
      "Call launch_bot with host, port, and username or accountId first.",
    );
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
      navigation: session.getNavigationState(),
      render: summary,
    };
  }

  getHud(botId?: string) {
    const session = this.resolveSession(botId);
    return { botId: session.id, hud: session.getHudState() };
  }

  disconnectBot(botId?: string, reason?: string): { bot: BotInfo } {
    const session = this.resolveSession(botId);
    const username = session.getInfo().username;
    const previousState = session.getInfo().state;
    session.requestDisconnect(reason?.trim() || "Disconnected from Cheese MCP");
    this.renderer.releaseBot(session.id);
    const bot = session.getInfo();
    session.dispose();
    this.session = null;
    this.lastBotState = null;
    this.stopHeartbeat();
    if (previousState === "disconnected") {
      this.recordActivity({
        botId: bot.id,
        username,
        kind: "disconnect",
        message: "Removed disconnected bot session from Cheese",
      });
    }
    this.notifyChanged();
    return { bot };
  }

  chat(botId: string | undefined, message: string, whisperTo?: string) {
    const session = this.resolveSession(botId);
    const username = session.getInfo().username;
    const result = session.chat(message, whisperTo);
    this.recordActivity({
      botId: session.id,
      username,
      kind: "action",
      message: result.whisperTo
        ? `Whispered ${result.whisperTo}: ${previewMessage(result.message)}`
        : `Chat: ${previewMessage(result.message)}`,
    });
    this.notifyChanged();
    return { botId: session.id, ...result };
  }

  async look(botId: string | undefined, input: BotLookInput) {
    const session = this.resolveSession(botId);
    const username = session.getInfo().username;
    const rotation = await session.look(input);
    const target = input.lookAt
      ? `at ${input.lookAt.x}, ${input.lookAt.y}, ${input.lookAt.z}`
      : `to yaw ${rotation.yawDegrees}°, pitch ${rotation.pitchDegrees}°`;
    this.recordActivity({
      botId: session.id,
      username,
      kind: "action",
      message: `Aimed camera ${target}`,
    });
    this.notifyChanged();
    return { botId: session.id, rotation };
  }

  async walkTo(botId: string | undefined, input: BotWalkInput) {
    const session = this.resolveSession(botId);
    const result = await session.walkTo(input);
    return {
      botId: session.id,
      username: session.getInfo().username,
      position: session.getInfo().position,
      ...result,
    };
  }

  follow(botId: string | undefined, input: BotFollowInput) {
    const session = this.resolveSession(botId);
    const result = session.follow(input);
    return {
      botId: session.id,
      username: session.getInfo().username,
      position: session.getInfo().position,
      ...result,
    };
  }

  stopNavigation(botId?: string) {
    const session = this.resolveSession(botId);
    const result = session.stopNavigation();
    return {
      botId: session.id,
      controls: session.getControls(),
      position: session.getInfo().position,
      ...result,
    };
  }

  setControl(
    botId: string | undefined,
    control: string,
    state: boolean,
    durationMs?: number,
  ): { botId: string; controls: BotControlName[] } {
    const session = this.resolveSession(botId);
    const username = session.getInfo().username;
    const controls = session.setControl(control, state, durationMs);
    this.recordActivity({
      botId: session.id,
      username,
      kind: "action",
      message: state
        ? `Held ${control}${durationMs ? ` for ${durationMs} ms` : ""}`
        : `Released ${control}`,
    });
    this.notifyChanged();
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
    const username = session.getInfo().username;
    await session.clickSlot(slot, mouseButton, mode);
    this.recordActivity({
      botId: session.id,
      username,
      kind: "action",
      message: `Clicked slot ${slot} (button ${mouseButton}, mode ${mode})`,
    });
    this.notifyChanged();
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
    const closed = session.closeWindow();
    if (closed) {
      this.recordActivity({
        botId: session.id,
        username: session.getInfo().username,
        kind: "action",
        message: "Closed the open window",
      });
      this.notifyChanged();
    }
    return { botId: session.id, closed };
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
    this.recordActivity({
      botId: session.id,
      username: data.username,
      kind: "render",
      message: `Rendered screenshot ${result.width}×${result.height} ${result.format.toUpperCase()}${
        result.savedTo ? " (saved to disk)" : ""
      }`,
    });
    this.notifyChanged();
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
    this.recordActivity({
      botId: session.id,
      username: data.username,
      kind: "render",
      message: `Rendered panorama ${result.faces} faces (${result.width}×${result.height} ${result.format.toUpperCase()})`,
    });
    this.notifyChanged();
    return result;
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    this.stopHeartbeat();
    if (this.session) {
      this.renderer.releaseBot(this.session.id);
      this.session.dispose();
      this.session = null;
    }
    this.lastBotState = null;
    mineflayerPromise = null;
  }
}
