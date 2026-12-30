import { join } from "node:path";
import {
  BOT_ACTIVITY_LIMIT,
  type BotActivityEntry,
  type BotActivityKind,
  type BotActivityStatus,
  isBotActiveState,
} from "@shared/contracts/bots";
import type { Account, ProxyState } from "@shared/contracts/models";
import type { LiveViewStatus } from "@shared/live/liveView";
import { isValidUsername } from "@shared/validation/validation";
import type { PacketGate } from "@/main/proxy/controllers/proxySessionTypes";
import type { RenderSessionData } from "./BotRenderer";
import { BotSession } from "./BotSession";
import { collectBlockAt, collectBlockMatches } from "./blocks";
import {
  collectEntityDetails,
  collectEntityDetailsMatches,
  collectEntityMatches,
  collectInventorySnapshot,
  collectNearbyEntities,
  collectPositionSnapshot,
  collectScoreboardState,
  collectTabList,
  describeBotLifecycle,
  serializeWindow,
} from "./botState";
import { BOT_DEFAULT_VIEW_DISTANCE } from "./constants";
import { BotError } from "./errors";
import { loadMineflayer, resetMineflayerRuntime } from "./mineflayerRuntime";
import { RenderService } from "./RenderService";
import type { SessionPacketMonitor } from "./SessionPacketMonitor";
import type {
  BlockFace,
  BotAuthMode,
  BotBlockAtResult,
  BotBlockSnapshot,
  BotChatState,
  BotControlName,
  BotEntitySnapshot,
  BotFactory,
  BotFollowInput,
  BotInfo,
  BotInventorySnapshot,
  BotItemStack,
  BotLifecycleState,
  BotLookInput,
  BotPositionSnapshot,
  BotScoreboardState,
  BotServiceSnapshot,
  BotSnapshot,
  BotTabList,
  BotWalkInput,
  BotWindowSnapshot,
  EntityQuery,
  EntityWaitFilter,
  FindBlocksQuery,
  InstallAssetsResult,
  ItemHand,
  ItemUseAction,
  LaunchBotInput,
  LiveFrameInput,
  MineflayerBot,
  NearbyEntity,
  PanoramaInput,
  PanoramaResult,
  Point3,
  RenderInfo,
  ScreenshotInput,
  ScreenshotResult,
} from "./types";
import type { ClickSlotOverrides } from "./windowClick";

export interface BotServiceOptions {
  dataDir: string;
  downloadsDir: string;
  now?: () => number;
  getAccounts: () => Account[];
  getSelectedAccountId: () => string | null;
  getPreferredVersion: () => string | undefined;
  botFactory?: BotFactory;
  bedrockSamplesPath?: string | null;
  /** Shared render service; when omitted, this service creates its own. */
  renderService?: RenderService;
  /** Current proxy state; an active proxy listener/session owns the window's session slot. */
  getProxyState?: () => ProxyState;
  /** True while the proxy is starting or listening, even before sessionActive flips. */
  isProxyListeningOrStarting?: () => boolean;
  /** Fired whenever a bot changes state, acts, renders, or disconnects. */
  onChanged?: (snapshot: BotServiceSnapshot) => void;
  /** Live packet journal shared with session tools. */
  packetMonitor?: SessionPacketMonitor;
  /** Shared live interception gate applied to bot incoming and outgoing packets. */
  gatePacket?: PacketGate;
  /** Called when a bot session ends so shared intercept queues can be released. */
  onSessionEnded?: () => void;
}

export interface LaunchBotResult {
  info: BotInfo;
  timedOut: boolean;
  warning: string | null;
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
    `Bot (${info.username}) ${info.kicked ? "was kicked" : "failed to spawn"}: ${message}`,
    "Check the host, port, version, account mode, and server whitelist, then launch again.",
    {
      state: info.state,
      kicked: info.kicked,
      error: info.error,
    },
  );
}

export class BotService {
  private session: BotSession | null = null;
  private lastBotState: BotLifecycleState | null = null;
  private readonly renderer: RenderService;
  private readonly now: () => number;
  private readonly recentActivity: BotActivityEntry[] = [];
  private activitySequence = 1;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private disposed = false;

  constructor(private readonly options: BotServiceOptions) {
    this.now = options.now ?? (() => Date.now());
    this.renderer =
      options.renderService ??
      new RenderService({
        dataDir: options.dataDir,
        downloadsDir: options.downloadsDir,
        now: this.now,
        getPreferredVersion: options.getPreferredVersion,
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
    username: string;
    kind: BotActivityKind;
    message: string;
    status?: BotActivityStatus;
  }): void {
    this.recentActivity.unshift({
      id: this.activitySequence++,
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
    return this.session !== null && isBotActiveState(this.session.getInfo().state);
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
      const base = { username: info.username };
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
    if (isBotActiveState(info.state)) {
      this.ensureHeartbeat();
    } else {
      this.options.packetMonitor?.cancelWaiters("bot");
      if (!this.hasActiveSession()) this.stopHeartbeat();
      if (previous && isBotActiveState(previous)) this.options.onSessionEnded?.();
    }
    this.notifyChanged();
  }

  private handleSessionNavigation(session: BotSession): void {
    if (this.session !== session) return;
    const navigation = session.getNavigationState();
    const base = { username: session.getInfo().username };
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
    return this.renderer.getSupportedVersions();
  }

  async getDefaultBotVersion(): Promise<string> {
    return this.renderer.getDefaultBotVersion();
  }

  async getRenderInfo(): Promise<RenderInfo> {
    return this.renderer.getRenderInfo();
  }

  async installRenderAssets(): Promise<InstallAssetsResult> {
    this.ensureUsable();
    try {
      const result = await this.renderer.installAssets();
      this.recordActivity({
        username: "Cheese",
        kind: "action",
        message: result.alreadyPresent
          ? "Render assets already installed"
          : "Render assets installed",
      });
      this.notifyChanged();
      return result;
    } catch (error) {
      this.recordActivity({
        username: "Cheese",
        kind: "error",
        status: "error",
        message: `Install render assets failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      });
      this.notifyChanged();
      throw error;
    }
  }

  /**
   * A window owns at most one Minecraft session. A proxied session (or a
   * listening proxy that a client can join) blocks launching a bot.
   */
  private assertNoProxySession(): void {
    const proxyState = this.options.getProxyState?.();
    const starting = this.options.isProxyListeningOrStarting?.() === true;
    const listening = proxyState?.status === "listening" || starting;
    if (!listening) return;
    const sessionActive = proxyState?.sessionActive === true;
    throw new BotError(
      "session_active",
      "A session is already active",
      sessionActive
        ? "Cheese handles one Minecraft session per window. Disconnect the Minecraft client before launching a bot."
        : "Cheese handles one Minecraft session per window. Cheese is listening for a Minecraft client; stop listening before launching a bot.",
      sessionActive
        ? "Disconnect the Minecraft client or stop listening, then launch the bot."
        : "Stop listening, then launch the bot.",
      {
        proxyStatus: proxyState?.status ?? "listening",
        sessionActive,
      },
    );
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
    this.assertNoProxySession();
    if (this.session) {
      const current = this.session.getInfo();
      if (isBotActiveState(current.state)) {
        throw new BotError(
          "bot_already_running",
          "A bot is already running",
          `Only one Mineflayer bot is allowed per Cheese window. The current bot (${current.username}) is ${describeBotLifecycle(current.state)}.`,
          "Disconnect the current bot with disconnect_bot, then launch another.",
          { username: current.username, state: current.state },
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

    this.options.packetMonitor?.clearSource("bot");
    this.options.packetMonitor?.clearSource("session");
    const session = new BotSession({
      label: input.label?.trim() || null,
      host,
      port: input.port,
      username: identity.username,
      auth: identity.auth,
      requestedVersion,
      viewDistance,
      bot,
      now: this.now,
      onPacket: (observation) => this.options.packetMonitor?.record("bot", observation),
      gatePacket: this.options.gatePacket,
    });
    pendingSession.current = session;
    session.on("state", () => this.handleSessionState(session));
    session.on("hud", () => this.notifyChanged());
    session.on("navigation", () => this.handleSessionNavigation(session));
    if (authPrompt) session.setAuthPrompt(authPrompt);
    session.on("closed", () => {
      this.renderer.releaseBot();
    });
    const previousSession = this.session;
    this.session = session;
    this.lastBotState = "connecting";
    if (previousSession) {
      // Replace a retained terminal session; active sessions are rejected above.
      this.renderer.releaseBot();
      previousSession.dispose();
    }
    this.recordActivity({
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
      if (isBotActiveState(info.state) && info.state !== "ready") {
        timedOut = true;
        warning = info.authPrompt
          ? `Microsoft sign-in is waiting. Open ${info.authPrompt.verificationUri} and enter code ${info.authPrompt.userCode}, then call get_state.`
          : `The bot is ${describeBotLifecycle(info.state)} after ${timeoutMs} ms and may still spawn. Call get_state to check again.`;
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
      active: bots.filter((bot) => isBotActiveState(bot.state)).length,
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

  private resolveSession(): BotSession {
    if (this.session) return this.session;
    throw new BotError(
      "bot_not_found",
      "No bot is running",
      "No Mineflayer bot has been launched in this Cheese window.",
      "Call launch_bot with host, port, and username or accountId first.",
    );
  }

  private requireReadySession(action = "render"): BotSession {
    const session = this.resolveSession();
    const info = session.getInfo();
    if (info.state !== "ready" || !info.spawned) {
      throw new BotError(
        "bot_not_ready",
        `Bot is not ready to ${action}`,
        `The bot is ${describeBotLifecycle(info.state)}${info.error ? `: ${info.error}` : "."}`,
        "Call get_state to inspect the connection; wait for spawn or disconnect and launch again.",
        { state: info.state, error: info.error },
      );
    }
    return session;
  }

  /** Whether a bot in this window is currently connecting, spawning, or ready. */
  hasActiveBot(): boolean {
    return this.hasActiveSession();
  }

  /** Whether a bot session is retained, including a terminal error/disconnected one. */
  hasSession(): boolean {
    return this.session !== null;
  }

  /** Active bot details, or null when no bot holds the session slot. */
  getActiveBot(): BotInfo | null {
    if (!this.session || !this.hasActiveSession()) return null;
    return this.session.getInfo();
  }

  getSnapshot(): BotSnapshot {
    const session = this.resolveSession();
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

  getHud() {
    const session = this.resolveSession();
    return { hud: session.getHudState() };
  }

  getPosition(): BotPositionSnapshot {
    const session = this.requireReadySession("inspect position");
    return collectPositionSnapshot(session.bot);
  }

  getWindow(): BotWindowSnapshot | null {
    const session = this.requireReadySession("inspect the open window");
    return serializeWindow(session.bot.currentWindow);
  }

  getInventory(): BotInventorySnapshot {
    const session = this.requireReadySession("inspect inventory");
    return collectInventorySnapshot(session.bot);
  }

  getScoreboard(): BotScoreboardState {
    const session = this.requireReadySession("inspect the scoreboard");
    return collectScoreboardState(session.bot);
  }

  getChatState(): BotChatState {
    const session = this.requireReadySession("inspect chat");
    return session.getChatState();
  }

  getTabList(): BotTabList {
    const session = this.requireReadySession("inspect the tab list");
    return collectTabList(session.bot);
  }

  getEntities(query: EntityQuery): { entities: NearbyEntity[]; total: number } {
    const session = this.requireReadySession("inspect nearby entities");
    return collectEntityMatches(session.bot, query);
  }

  getBlock(position: Point3): BotBlockAtResult {
    const session = this.requireReadySession("inspect a block");
    return collectBlockAt(session.bot, position);
  }

  findBlocks(query: FindBlocksQuery): {
    blocks: BotBlockSnapshot[];
    count: number;
    origin: Point3 | null;
  } {
    const session = this.requireReadySession("find blocks");
    return collectBlockMatches(session.bot, query);
  }

  getEntity(entityId: number): BotEntitySnapshot | null {
    const session = this.requireReadySession("inspect an entity");
    return collectEntityDetails(session.bot, entityId);
  }

  getEntityMatches(filter: EntityWaitFilter): {
    entities: BotEntitySnapshot[];
    total: number;
  } {
    const session = this.requireReadySession("inspect nearby entities");
    return collectEntityDetailsMatches(session.bot, filter);
  }

  performItemUse(input: { hand: ItemHand; action: ItemUseAction; durationMs?: number }): {
    username: string;
    hand: ItemHand;
    action: ItemUseAction;
    using: boolean;
    durationMs: number | null;
  } {
    const session = this.resolveSession();
    const username = session.getInfo().username;
    const result = session.performItemUse(input);
    this.recordActivity({
      username,
      kind: "action",
      message:
        result.action === "release"
          ? "Released item use"
          : `Used ${result.hand === "offhand" ? "offhand" : "held"} item`,
    });
    this.notifyChanged();
    return { username, ...result };
  }

  async interactBlock(input: {
    x: number;
    y: number;
    z: number;
    face: BlockFace;
    hand: ItemHand;
  }): Promise<{
    username: string;
    position: Point3;
    face: BlockFace;
    hand: ItemHand;
    block: BotBlockSnapshot;
    interacted: true;
  }> {
    const session = this.resolveSession();
    const username = session.getInfo().username;
    const result = await session.interactBlock(input);
    this.recordActivity({
      username,
      kind: "action",
      message: `Interacted with ${result.block.displayName} at ${formatCoordinate(result.position.x)}, ${formatCoordinate(result.position.y)}, ${formatCoordinate(result.position.z)}`,
    });
    this.notifyChanged();
    return { username, ...result };
  }

  async placeBlock(input: {
    x: number;
    y: number;
    z: number;
    against: BlockFace;
    hand: ItemHand;
  }): Promise<{
    username: string;
    position: Point3;
    supportPosition: Point3;
    against: BlockFace;
    face: BlockFace;
    hand: ItemHand;
    support: BotBlockSnapshot;
    sent: true;
  }> {
    const session = this.resolveSession();
    const username = session.getInfo().username;
    const result = await session.placeBlock(input);
    this.recordActivity({
      username,
      kind: "action",
      message: `Placed a block at ${formatCoordinate(result.position.x)}, ${formatCoordinate(result.position.y)}, ${formatCoordinate(result.position.z)}`,
    });
    this.notifyChanged();
    return { username, ...result };
  }

  async breakBlock(input: { x: number; y: number; z: number }): Promise<{
    username: string;
    position: Point3;
    face: BlockFace;
    block: BotBlockSnapshot;
    sent: true;
    waitedMs: number;
  }> {
    const session = this.resolveSession();
    const username = session.getInfo().username;
    const result = await session.breakBlock(input);
    this.recordActivity({
      username,
      kind: "action",
      message: `Broke ${result.block.displayName} at ${formatCoordinate(result.position.x)}, ${formatCoordinate(result.position.y)}, ${formatCoordinate(result.position.z)}`,
    });
    this.notifyChanged();
    return { username, ...result };
  }

  attackEntity(entityId: number): {
    username: string;
    entityId: number;
    entity: BotEntitySnapshot | null;
    sent: true;
  } {
    const session = this.resolveSession();
    const username = session.getInfo().username;
    const result = session.attackEntity(entityId);
    this.recordActivity({
      username,
      kind: "action",
      message: `Attacked entity ${entityId}`,
    });
    this.notifyChanged();
    return { username, ...result };
  }

  async interactEntity(
    entityId: number,
    hand: ItemHand,
  ): Promise<{
    username: string;
    entityId: number;
    hand: ItemHand;
    entity: BotEntitySnapshot | null;
    sent: true;
  }> {
    const session = this.resolveSession();
    const username = session.getInfo().username;
    const result = await session.interactEntity(entityId, hand);
    this.recordActivity({
      username,
      kind: "action",
      message: `Interacted with entity ${entityId} (${hand})`,
    });
    this.notifyChanged();
    return { username, ...result };
  }

  respawn(force: boolean): {
    username: string;
    sent: boolean;
    aliveBefore: boolean;
  } {
    const session = this.resolveSession();
    const username = session.getInfo().username;
    const result = session.respawn(force);
    if (result.sent) {
      this.recordActivity({
        username,
        kind: "action",
        message: "Requested respawn",
      });
      this.notifyChanged();
    }
    return { username, ...result };
  }

  sendPlayPacket(
    name: string,
    data: Record<string, unknown>,
  ): {
    username: string;
    name: string;
    sent: true;
  } {
    const session = this.resolveSession();
    const username = session.getInfo().username;
    const result = session.sendPlayPacket(name, data);
    this.recordActivity({
      username,
      kind: "action",
      message: `Sent packet ${result.name}`,
    });
    this.notifyChanged();
    return { username, ...result };
  }

  sendPlayRawPacket(raw: Buffer): {
    username: string;
    name: "raw_payload";
    sent: true;
    rawBytes: number;
    rawHex: string;
  } {
    const session = this.resolveSession();
    const username = session.getInfo().username;
    const result = session.sendPlayRawPacket(raw);
    this.recordActivity({
      username,
      kind: "action",
      message: `Sent raw packet payload (${result.rawBytes} byte${result.rawBytes === 1 ? "" : "s"})`,
    });
    this.notifyChanged();
    return { username, ...result };
  }

  disconnectBot(reason?: string): { bot: BotInfo } {
    const session = this.resolveSession();
    const username = session.getInfo().username;
    const previousState = session.getInfo().state;
    session.requestDisconnect(reason?.trim() || "Disconnected from Cheese MCP");
    this.renderer.releaseBot();
    const bot = session.getInfo();
    session.dispose();
    this.session = null;
    this.lastBotState = null;
    this.stopHeartbeat();
    this.options.packetMonitor?.cancelWaiters("bot");
    this.options.onSessionEnded?.();
    if (previousState === "disconnected") {
      this.recordActivity({
        username,
        kind: "disconnect",
        message: "Removed disconnected bot session from Cheese",
      });
    }
    this.notifyChanged();
    return { bot };
  }

  chat(message: string, whisperTo?: string) {
    const session = this.resolveSession();
    const username = session.getInfo().username;
    const result = session.chat(message, whisperTo);
    this.recordActivity({
      username,
      kind: "action",
      message: result.whisperTo
        ? `Whispered ${result.whisperTo}: ${previewMessage(result.message)}`
        : `Chat: ${previewMessage(result.message)}`,
    });
    this.notifyChanged();
    return result;
  }

  async look(input: BotLookInput) {
    const session = this.resolveSession();
    const username = session.getInfo().username;
    const rotation = await session.look(input);
    const target = input.lookAt
      ? `at ${input.lookAt.x}, ${input.lookAt.y}, ${input.lookAt.z}`
      : `to yaw ${rotation.yawDegrees}°, pitch ${rotation.pitchDegrees}°`;
    this.recordActivity({
      username,
      kind: "action",
      message: `Aimed camera ${target}`,
    });
    this.notifyChanged();
    return { rotation };
  }

  async walkTo(input: BotWalkInput) {
    const session = this.resolveSession();
    const result = await session.walkTo(input);
    return {
      username: session.getInfo().username,
      position: session.getInfo().position,
      ...result,
    };
  }

  follow(input: BotFollowInput) {
    const session = this.resolveSession();
    const result = session.follow(input);
    return {
      username: session.getInfo().username,
      position: session.getInfo().position,
      ...result,
    };
  }

  stopNavigation() {
    const session = this.resolveSession();
    const result = session.stopNavigation();
    return {
      controls: session.getControls(),
      position: session.getInfo().position,
      ...result,
    };
  }

  setControl(control: string, state: boolean, durationMs?: number): { controls: BotControlName[] } {
    const session = this.resolveSession();
    const username = session.getInfo().username;
    const controls = session.setControl(control, state, durationMs);
    this.recordActivity({
      username,
      kind: "action",
      message: state
        ? `Held ${control}${durationMs ? ` for ${durationMs} ms` : ""}`
        : `Released ${control}`,
    });
    this.notifyChanged();
    return { controls };
  }

  selectSlot(slot: number): {
    username: string;
    selectedSlot: number;
    heldItem: BotItemStack | null;
  } {
    const session = this.resolveSession();
    const username = session.getInfo().username;
    const result = session.selectSlot(slot);
    this.recordActivity({
      username,
      kind: "action",
      message: `Selected hotbar slot ${slot}`,
    });
    this.notifyChanged();
    return { username, ...result };
  }

  async clickSlot(
    slot: number,
    mouseButton: number,
    mode: number,
    overrides?: ClickSlotOverrides,
  ): Promise<{
    clicked: true;
    slot: number;
    mouseButton: number;
    mode: number;
    menu: BotWindowSnapshot | null;
    packet?: { name: string; params: Record<string, unknown> };
  }> {
    const session = this.resolveSession();
    const username = session.getInfo().username;
    const result = await session.clickSlot(slot, mouseButton, mode, overrides);
    this.recordActivity({
      username,
      kind: "action",
      message: `Clicked slot ${slot} (button ${mouseButton}, mode ${mode})`,
    });
    this.notifyChanged();
    return {
      clicked: true,
      slot,
      mouseButton,
      mode,
      menu: serializeWindow(session.bot.currentWindow),
      ...(result.packet ? { packet: result.packet } : {}),
    };
  }

  closeWindow(): { closed: boolean } {
    const session = this.resolveSession();
    const closed = session.closeWindow();
    if (closed) {
      this.recordActivity({
        username: session.getInfo().username,
        kind: "action",
        message: "Closed the open window",
      });
      this.notifyChanged();
    }
    return { closed };
  }

  /** Live-view status for the retained bot session, or null when no bot exists. */
  getLiveViewStatus(): LiveViewStatus | null {
    if (!this.session) return null;
    const info = this.withRenderWarnings(this.session);
    const base = {
      source: "bot" as const,
      username: info.username,
      version: info.version ?? info.requestedVersion,
      warnings: info.warnings,
    };
    if (info.state === "ready" && info.spawned) {
      return { ...base, state: "ready", message: null };
    }
    if (info.state === "error" || info.state === "disconnected") {
      return {
        ...base,
        state: "error",
        message:
          info.error ??
          (info.kicked ? "The bot was kicked from the server." : `The bot ${info.state}.`),
      };
    }
    const message = info.authPrompt
      ? `Waiting for Microsoft sign-in (code ${info.authPrompt.userCode}).`
      : info.state === "spawning"
        ? "Bot is spawning…"
        : "Bot is connecting…";
    return { ...base, state: "connecting", message };
  }

  /** Render one live-viewer frame without recording bot activity. */
  async renderLiveFrame(input: LiveFrameInput): Promise<ScreenshotResult> {
    const session = this.requireReadySession("render a live frame");
    const data = this.renderDataFor(session);
    const result = await this.renderer.renderScreenshot(data, {
      ...input,
      viewDistance: input.viewDistance ?? session.viewDistance,
      format: "jpeg",
      save: false,
    });
    session.setWarnings(result.warnings);
    return result;
  }

  private renderDataFor(session: BotSession): RenderSessionData {
    const info = this.withRenderWarnings(session);
    return {
      username: session.bot.username || info.username,
      bot: session.bot,
      hud: session.getHudState(),
      warnings: info.warnings,
    };
  }

  async captureScreenshot(input: ScreenshotInput): Promise<ScreenshotResult> {
    const session = this.requireReadySession("render a screenshot");
    const data = this.renderDataFor(session);
    const result = await this.renderer.renderScreenshot(data, {
      ...input,
      viewDistance: input.viewDistance ?? session.viewDistance,
    });
    session.setWarnings(result.warnings);
    this.recordActivity({
      username: data.username,
      kind: "render",
      message: `Rendered screenshot ${result.width}×${result.height} ${result.format.toUpperCase()}${
        result.savedTo ? " (saved to disk)" : ""
      }`,
    });
    this.notifyChanged();
    return result;
  }

  async capturePanorama(input: PanoramaInput): Promise<PanoramaResult> {
    const session = this.requireReadySession("render a panorama");
    const data = this.renderDataFor(session);
    const result = await this.renderer.renderPanorama(data, {
      ...input,
      viewDistance: input.viewDistance ?? session.viewDistance,
    });
    session.setWarnings(result.warnings);
    this.recordActivity({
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
      this.renderer.releaseBot();
      this.session.dispose();
      this.session = null;
    }
    this.lastBotState = null;
    resetMineflayerRuntime();
  }
}
