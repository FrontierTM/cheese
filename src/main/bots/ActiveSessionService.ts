import { isBotActiveState } from "@shared/contracts/bots";
import { createIdleLiveViewStatus, type LiveViewStatus } from "@shared/live/liveView";
import { toJsonSafe } from "@/main/capture/preview/jsonSafe";
import { validatePacketData } from "@/main/protocol/packetSyntax";
import type { BotService } from "./BotService";
import { blockFingerprint } from "./blocks";
import { matchesTextQuery } from "./botState";
import { BotError } from "./errors";
import { ActionSnapshotStore, diffActionSnapshots } from "./gui/ActionSnapshots";
import type { DialogActionRecord, DialogRecord } from "./gui/dialogState";
import { buildDialogClickPacket } from "./gui/dialogSubmit";
import { type FormattedWindowHistoryEntry, GuiDebugService } from "./gui/GuiDebugService";
import type { CaptureFilterInput, CaptureListOptions } from "./gui/PacketCaptures";
import { summarizePacket } from "./gui/packetSummary";
import {
  describeItemSemantics,
  diffWindowSnapshots,
  itemMatchesLore,
  itemMatchesPdcKey,
  itemMatchesText,
  listWindowItems,
  type WindowSnapshotDiff,
  windowFingerprint,
  windowSlotForInventoryIndex,
  withItemIndices,
} from "./gui/snapshotOps";
import { flattenSearchText } from "./itemSemantics";
import type { RenderService } from "./RenderService";
import type {
  SessionPacketEvent,
  SessionPacketMonitor,
  SessionPacketSource,
} from "./SessionPacketMonitor";
import type { SessionRenderService, SessionRenderSnapshot } from "./SessionRenderService";
import {
  buildChatPredicate,
  buildPacketPredicate,
  compileRegex,
  filterChatMessages,
  filterInventorySnapshot,
  filterWindowSnapshot,
  matchesOptionalText,
  matchingScoreboards,
  type PacketQuery,
  type ScoreboardPosition,
  scoreboardFingerprint,
  type WindowFilter,
  waitForCondition,
  windowMatchesFilter,
} from "./sessionQueries";
import type {
  BlockFace,
  BotBlockAtResult,
  BotBlockSnapshot,
  BotChatMessage,
  BotChatState,
  BotControlName,
  BotEntitySnapshot,
  BotFollowInput,
  BotFollowResult,
  BotHudState,
  BotInventorySnapshot,
  BotItemStack,
  BotLookInput,
  BotNavigationSnapshot,
  BotPositionSnapshot,
  BotRenderSummary,
  BotScoreboardState,
  BotSnapshot,
  BotStopResult,
  BotTabList,
  BotWalkInput,
  BotWalkResult,
  BotWindowSnapshot,
  ChatQuery,
  EntityQuery,
  EntityWaitFilter,
  FindBlocksQuery,
  InstallAssetsResult,
  InventoryQuery,
  ItemHand,
  ItemUseAction,
  LiveFrameInput,
  NearbyEntity,
  PanoramaInput,
  PanoramaResult,
  Point3,
  RenderInfo,
  ScreenshotInput,
  ScreenshotResult,
  WindowQuery,
} from "./types";
import type { ClickSlotOverrides } from "./windowClick";

export interface BotSessionState extends BotSnapshot {
  source: "bot";
  active: boolean;
  ready: boolean;
}

export interface ActiveProxySessionState extends SessionRenderSnapshot {
  source: "session";
  hud: BotHudState | null;
  render: BotRenderSummary;
  controls: BotControlName[];
  navigation: BotNavigationSnapshot;
  nearbyEntities: NearbyEntity[];
}

export interface InactiveSessionState extends SessionRenderSnapshot {
  source: null;
  hud: null;
  render: BotRenderSummary;
}

export type ActiveSessionState = BotSessionState | ActiveProxySessionState | InactiveSessionState;

/** Raw result of rendering one live-viewer frame from the active session source. */
export type LiveFrameRenderOutcome =
  | { status: "frame"; frame: ScreenshotResult; live: LiveViewStatus }
  | { status: "unavailable"; live: LiveViewStatus }
  | { status: "error"; live: LiveViewStatus; message: string };

export type WindowInspectionInput = WindowInspectionOptions;
export type InventoryInspectionInput = InventoryQuery;
export type ChatInspectionInput = ChatQuery;
export type EntityInspectionInput = EntityQuery;

export interface PacketWaitInput extends PacketQuery {
  timeoutMs: number;
  count: number;
  lookbackMs: number;
  includeData: boolean;
  includeRawHex: boolean;
}

export interface SessionPacketListInput extends PacketQuery {
  limit: number;
  order: "newest" | "oldest";
  includeData: boolean;
  includeRawHex: boolean;
  afterSequence?: number;
  sinceMs?: number;
}

export interface PacketSequenceStepInput {
  name: string;
  data: Record<string, unknown>;
  delayMs?: number;
}

export interface SendPacketSequenceInput {
  packets: PacketSequenceStepInput[];
  stopOnError: boolean;
}

export interface ChatWaitInput {
  channel?: BotChatMessage["channel"];
  sender?: string;
  contains?: string;
  regex?: string;
  caseSensitive: boolean;
  timeoutMs: number;
  count: number;
  includeExisting: boolean;
  afterId?: number;
  negative?: boolean;
}

export interface WindowWaitInput {
  expect: "open" | "closed" | "changed";
  windowId?: number;
  type?: string;
  title?: string;
  slot?: number;
  slotEmpty?: boolean;
  item?: string;
  timeoutMs: number;
}

export interface ScoreboardWaitInput {
  position: ScoreboardPosition | "any";
  expect: "present" | "absent" | "changed";
  title?: string;
  contains?: string;
  timeoutMs: number;
}

export interface EntityWaitInput extends EntityWaitFilter {
  expect: "present" | "absent" | "changed";
  timeoutMs: number;
}

export interface BlockWaitInput {
  position: Point3;
  expect: "is" | "not" | "changed";
  block?: string;
  timeoutMs: number;
}

export interface UseItemInput {
  hand: ItemHand;
  action: ItemUseAction;
  durationMs?: number;
}

export interface InteractBlockInput {
  x: number;
  y: number;
  z: number;
  face: BlockFace;
  hand: ItemHand;
}

export interface PlaceBlockInput {
  x: number;
  y: number;
  z: number;
  against: BlockFace;
  hand: ItemHand;
}

export interface BreakBlockInput {
  x: number;
  y: number;
  z: number;
}

export interface RespawnInput {
  force: boolean;
}

export interface WindowInspectionOptions extends WindowQuery {
  authoritative?: boolean;
}

export interface ClickSlotAndWaitInput {
  slot: number;
  mouseButton: number;
  mode: number;
  overrides?: ClickSlotOverrides;
  timeoutMs: number;
  settleMs: number;
}

export interface WindowSettleInput {
  quietMs: number;
  timeoutMs: number;
  windowId?: number;
  type?: string;
  title?: string;
  slot?: number;
  slotEmpty?: boolean;
  item?: string;
}

export interface WindowHistoryInput {
  windowId?: number;
  limit: number;
  order: "oldest" | "newest";
  sinceMs?: number;
  includeItems: boolean;
}

export interface WindowDiffInput {
  fromSnapshotId?: number;
  toSnapshotId?: number;
  fromSequence?: number;
  toSequence?: number;
  windowId?: number;
}

export interface SlotWaitInput {
  windowId?: number;
  type?: string;
  title?: string;
  slot?: number;
  empty?: boolean;
  name?: string;
  count?: number;
  minCount?: number;
  maxCount?: number;
  lore?: string;
  pdcKey?: string;
  pdcValue?: string;
  cursorPresent?: boolean;
  cursorName?: string;
  expect: "match" | "changed";
  timeoutMs: number;
}

export interface FindInWindowInput {
  query?: string;
  name?: string;
  lore?: string;
  pdcKey?: string;
  pdcValue?: string;
  region: "all" | "container" | "player";
  limit: number;
}

export interface SnapshotWindowInput {
  label?: string;
}

export interface DiffSnapshotInput {
  fromId?: number;
  toId?: number;
}

export interface SendPacketWaitInput {
  name: string;
  data: Record<string, unknown>;
  timeoutMs: number;
  settleMs: number;
  expect: Array<"any" | "window" | "slot" | "dialog" | "chat" | "scoreboard" | "packet">;
  waitNames?: string[];
  waitContains?: string;
  waitRegex?: string;
  waitDirection?: "incoming" | "outgoing";
  includeData: boolean;
  includeRawHex: boolean;
}

export interface DialogSubmitInput {
  buttonIndex?: number;
  label?: string;
  actionId?: string;
  inputs?: Record<string, unknown>;
  payload?: unknown;
  timeoutMs: number;
  settleMs: number;
}

export interface ChatRegexWaitInput {
  pattern: string;
  negative: boolean;
  channel?: BotChatMessage["channel"];
  sender?: string;
  caseSensitive: boolean;
  timeoutMs: number;
  count: number;
  includeExisting: boolean;
  afterId?: number;
}

export interface CollectChatInput {
  channel?: BotChatMessage["channel"];
  sender?: string;
  contains?: string;
  regex?: string;
  caseSensitive: boolean;
  timeoutMs: number;
  includeExisting: boolean;
  afterId?: number;
  untilContains?: string;
  untilRegex?: string;
  maxCount?: number;
}

export interface WindowEventsInput {
  sinceSequence?: number;
  sinceMs?: number;
  windowId?: number;
  names?: string[];
  categories?: string[];
  limit: number;
  order: "oldest" | "newest";
}

type LiveStateRead<T> = { status: "ready"; value: T } | { status: "pending" } | { status: "ended" };

function entityWaitFingerprint(entities: readonly BotEntitySnapshot[]): string {
  return JSON.stringify(
    [...entities]
      .sort((left, right) => left.id - right.id)
      .map(({ distance: _distance, ...entity }) => entity),
  );
}

function blockMatchesName(block: BotBlockSnapshot, query: string): boolean {
  return matchesTextQuery(`${block.name}\n${block.displayName}`, query);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Error/unavailable live outcome for a source that is not ready, or null when it is. */
function nonReadyLiveOutcome(
  live: LiveViewStatus,
  fallbackMessage?: string,
): LiveFrameRenderOutcome | null {
  if (live.state === "ready" && live.source) return null;
  if (live.state === "error") {
    return {
      status: "error",
      live,
      message: fallbackMessage ?? live.message ?? "The active session is not ready.",
    };
  }
  return { status: "unavailable", live };
}

function noActiveSessionError(): BotError {
  return new BotError(
    "session_not_active",
    "No active Minecraft session",
    "No Mineflayer bot or proxied Minecraft session is active in this Cheese window.",
    "Connect a Minecraft client through the Cheese proxy or launch a bot with launch_bot.",
  );
}

function latestChatId(messages: readonly BotChatMessage[]): number {
  let latest = 0;
  for (const message of messages) {
    if (message.id > latest) latest = message.id;
  }
  return latest;
}

function emptyChatState(): BotChatState {
  return { messages: [], actionBar: null, title: null };
}

function emptyScoreboard(): BotScoreboardState {
  return { sidebar: null, list: null, belowName: null };
}

function serializePacketEvent(
  event: SessionPacketEvent,
  includeData: boolean,
  includeRawHex = false,
) {
  const { data, raw, ...metadata } = event;
  return {
    ...metadata,
    ...(raw
      ? {
          rawBytes: raw.length,
          ...(includeRawHex ? { rawHex: raw.toString("hex") } : {}),
        }
      : {}),
    ...(includeData ? { data: toJsonSafe(data) } : {}),
  };
}

function describeSequenceError(error: unknown): {
  code?: string;
  title?: string;
  message: string;
  hint?: string;
} {
  if (error instanceof BotError) {
    return {
      code: error.code,
      title: error.title,
      message: error.message,
      ...(error.hint ? { hint: error.hint } : {}),
    };
  }
  if (error instanceof Error) return { message: error.message };
  return { message: String(error) };
}

/**
 * Resolves the single active Minecraft session in a Cheese window — either the
 * launched Mineflayer bot or the proxied client session — for shared state,
 * HUD, inspection, action, waiting, and rendering operations exposed by MCP.
 */
export class ActiveSessionService {
  private readonly gui: GuiDebugService;
  private readonly actionSnapshots = new ActionSnapshotStore();

  constructor(
    private readonly bots: BotService,
    private readonly sessions: SessionRenderService,
    private readonly renderer: RenderService,
    private readonly packetMonitor: SessionPacketMonitor,
    gui?: GuiDebugService,
  ) {
    this.gui = gui ?? new GuiDebugService(packetMonitor);
  }

  getGuiDebugService(): GuiDebugService {
    return this.gui;
  }

  private resolveTarget(): "bot" | "session" | null {
    if (this.bots.hasActiveBot()) return "bot";
    if (this.sessions.hasActiveSession()) return "session";
    if (this.bots.hasSession()) return "bot";
    return null;
  }

  private resolveLiveTarget(): "bot" | "session" | null {
    if (this.bots.hasActiveBot()) return "bot";
    if (this.sessions.hasActiveSession()) return "session";
    return null;
  }

  private targetUsername(target: "bot" | "session"): string {
    if (target === "bot") {
      return this.bots.getActiveBot()?.username ?? this.bots.getSnapshot().bot.username;
    }
    return this.sessions.getSnapshot().username ?? "Session";
  }

  getState(): ActiveSessionState {
    const target = this.resolveTarget();
    if (target === "bot") return this.botState();
    if (target === "session") return this.proxySessionState();
    return {
      source: null,
      ...this.sessions.getSnapshot(),
      hud: null,
      render: this.renderer.getSummary(),
    };
  }

  async getHud(): Promise<{ hud: BotHudState }> {
    const target = this.resolveTarget();
    if (target === "bot") return this.bots.getHud();
    if (target === "session") return this.sessions.requireActiveHud();
    throw noActiveSessionError();
  }

  async getPosition(): Promise<
    BotPositionSnapshot & { source: "bot" | "session"; username: string }
  > {
    const target = this.resolveTarget();
    if (target === "bot") {
      return {
        source: "bot",
        username: this.targetUsername("bot"),
        ...this.bots.getPosition(),
      };
    }
    if (target === "session") {
      return {
        source: "session",
        username: this.targetUsername("session"),
        ...(await this.sessions.getPosition()),
      };
    }
    throw noActiveSessionError();
  }

  async getWindow(input: WindowInspectionInput): Promise<{
    source: "bot" | "session";
    username: string;
    open: boolean;
    window: BotWindowSnapshot | null;
    matches?: BotItemStack[];
    authoritative?: boolean;
    authoritativeAvailable?: boolean;
    stateId?: number | null;
    snapshotId?: number | null;
    timestamp?: number | null;
    sequence?: number | null;
    liveWindow?: BotWindowSnapshot | null;
    pendingOptimistic?: boolean;
    optimisticChanges?: WindowSnapshotDiff;
    warning?: string;
  }> {
    const target = this.resolveTarget();
    const username = target ? this.targetUsername(target) : "";
    let window: BotWindowSnapshot | null = null;
    if (target === "bot") {
      window = this.bots.getWindow();
    } else if (target === "session") {
      window = await this.sessions.getWindow();
    } else {
      throw noActiveSessionError();
    }
    window = this.attachWindowMetadata(window, target);
    if (input.authoritative) {
      const entry =
        this.gui.authoritativeWindow(target) ?? this.gui.latestWindow(target, window?.id);
      const serverWindow = entry?.open ? entry.window : null;
      const diff = diffWindowSnapshots(
        serverWindow,
        window,
        serverWindow !== null,
        window !== null,
      );
      const pendingOptimistic =
        diff.slots.length > 0 ||
        diff.cursor.changed ||
        diff.open.changed ||
        diff.title.changed ||
        diff.stateId.changed;
      const filtered = filterWindowSnapshot(serverWindow, input);
      return {
        source: target,
        username,
        open: serverWindow !== null,
        window: filtered.window,
        ...(filtered.matches !== null ? { matches: filtered.matches } : {}),
        authoritative: true,
        authoritativeAvailable: entry !== null && serverWindow !== null,
        stateId: serverWindow?.stateId ?? null,
        snapshotId: entry?.open ? entry.snapshotId : null,
        timestamp: entry?.open ? entry.timestamp : null,
        sequence: entry?.open ? entry.sequence : null,
        liveWindow: window,
        pendingOptimistic,
        optimisticChanges: diff,
        ...(entry === null
          ? {
              warning:
                "No server-authoritative window packet has been observed yet; the live window is shown separately.",
            }
          : {}),
      };
    }
    const filtered = filterWindowSnapshot(window, input);
    return {
      source: target,
      username,
      open: window !== null,
      window: filtered.window,
      ...(filtered.matches !== null ? { matches: filtered.matches } : {}),
    };
  }

  async getInventory(input: InventoryInspectionInput): Promise<
    BotInventorySnapshot & {
      source: "bot" | "session";
      username: string;
      matches?: BotItemStack[];
      openWindowId?: number | null;
      windowOpen?: boolean;
      mergedFromWindow?: boolean;
      stateId?: number | null;
      playerSlots?: Array<{
        inventorySlot: number;
        windowSlot: number | null;
        item: BotItemStack | null;
      }>;
      windowPlayerSlots?: Array<{
        windowSlot: number;
        inventorySlot: number;
        item: BotItemStack;
      }>;
    }
  > {
    const target = this.resolveTarget();
    let inventory: BotInventorySnapshot;
    if (target === "bot") {
      inventory = this.bots.getInventory();
    } else if (target === "session") {
      inventory = await this.sessions.getInventory();
    } else {
      throw noActiveSessionError();
    }
    let liveOpen: BotWindowSnapshot | null = null;
    try {
      liveOpen = await this.liveWindowFor(target);
    } catch {
      liveOpen = null;
    }
    const authoritativeOpen = this.gui.authoritativeWindow(target);
    let openWindow =
      authoritativeOpen?.open && authoritativeOpen.window.id !== 0
        ? authoritativeOpen.window
        : this.attachWindowMetadata(liveOpen, target);
    if (openWindow && openWindow.id === 0) openWindow = null;
    const merged = this.mergeInventoryWithWindow(inventory, openWindow);
    const filtered = filterInventorySnapshot(merged.inventory, input);
    const playerSlots = input.includeEmpty
      ? merged.playerSlots
      : (merged.playerSlots.filter((entry) => entry.item !== null) as typeof merged.playerSlots);
    return {
      source: target,
      username: this.targetUsername(target),
      ...filtered.inventory,
      ...(filtered.matches !== null ? { matches: filtered.matches } : {}),
      ...merged.metadata,
      playerSlots,
      ...(merged.windowPlayerSlots.length > 0
        ? { windowPlayerSlots: merged.windowPlayerSlots }
        : {}),
    };
  }

  async getPlayerInventory(
    input: InventoryInspectionInput,
  ): Promise<Awaited<ReturnType<ActiveSessionService["getInventory"]>>> {
    return this.getInventory(input);
  }

  async getScoreboard(): Promise<{
    source: "bot" | "session";
    username: string;
    present: Array<"sidebar" | "list" | "below_name">;
    scoreboard: BotScoreboardState;
  }> {
    const target = this.resolveTarget();
    let scoreboard: BotScoreboardState;
    if (target === "bot") {
      scoreboard = this.bots.getScoreboard();
    } else if (target === "session") {
      scoreboard = await this.sessions.getScoreboard();
    } else {
      throw noActiveSessionError();
    }
    const present: Array<"sidebar" | "list" | "below_name"> = [];
    if (scoreboard.sidebar) present.push("sidebar");
    if (scoreboard.list) present.push("list");
    if (scoreboard.belowName) present.push("below_name");
    return {
      source: target,
      username: this.targetUsername(target),
      present,
      scoreboard,
    };
  }

  async getChat(input: ChatInspectionInput): Promise<{
    source: "bot" | "session";
    username: string;
    historyTotal: number;
    total: number;
    latestId: number;
    messages: BotChatMessage[];
    actionBar: BotChatState["actionBar"];
    title: BotChatState["title"];
  }> {
    const target = this.resolveTarget();
    if (!target) throw noActiveSessionError();
    const state = await this.chatStateFor(target);
    const matched = filterChatMessages(state.messages, {
      afterId: input.afterId,
      channel: input.channel,
      sender: input.sender,
      contains: input.contains,
      regex: input.regex,
      caseSensitive: input.caseSensitive,
    });
    const limit = Math.max(1, Math.trunc(input.limit));
    return {
      source: target,
      username: this.targetUsername(target),
      historyTotal: state.messages.length,
      total: matched.length,
      latestId: latestChatId(state.messages),
      messages: matched.slice(-limit),
      actionBar: state.actionBar,
      title: state.title,
    };
  }

  async getTabList(): Promise<{
    source: "bot" | "session";
    username: string;
    tabList: BotTabList;
  }> {
    const target = this.resolveTarget();
    let tabList: BotTabList;
    if (target === "bot") {
      tabList = this.bots.getTabList();
    } else if (target === "session") {
      tabList = await this.sessions.getTabList();
    } else {
      throw noActiveSessionError();
    }
    return {
      source: target,
      username: this.targetUsername(target),
      tabList,
    };
  }

  async getEntities(input: EntityInspectionInput): Promise<{
    source: "bot" | "session";
    username: string;
    position: Point3 | null;
    total: number;
    count: number;
    entities: NearbyEntity[];
  }> {
    const target = this.resolveTarget();
    const query: EntityQuery = {
      maxDistance: input.maxDistance ?? 32,
      limit: input.limit ?? 50,
      ...(input.category !== undefined ? { category: input.category } : {}),
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.username !== undefined ? { username: input.username } : {}),
    };
    let result: { entities: NearbyEntity[]; total: number };
    let position: Point3 | null;
    if (target === "bot") {
      result = this.bots.getEntities(query);
      position = this.bots.getPosition().position;
    } else if (target === "session") {
      result = await this.sessions.getEntities(query);
      position = (await this.sessions.getPosition()).position;
    } else {
      throw noActiveSessionError();
    }
    return {
      source: target,
      username: this.targetUsername(target),
      position,
      total: result.total,
      count: result.entities.length,
      entities: result.entities,
    };
  }

  async getBlock(position: Point3): Promise<{
    source: "bot" | "session";
    username: string;
    position: Point3;
    loaded: boolean;
    block: BotBlockSnapshot | null;
  }> {
    const target = this.resolveTarget();
    const point: Point3 = {
      x: Math.trunc(position.x),
      y: Math.trunc(position.y),
      z: Math.trunc(position.z),
    };
    let result: BotBlockAtResult;
    if (target === "bot") {
      result = this.bots.getBlock(point);
    } else if (target === "session") {
      result = await this.sessions.getBlock(point);
    } else {
      throw noActiveSessionError();
    }
    return {
      source: target,
      username: this.targetUsername(target),
      position: point,
      loaded: result.loaded,
      block: result.block,
    };
  }

  async findBlocks(query: FindBlocksQuery): Promise<{
    source: "bot" | "session";
    username: string;
    origin: Point3 | null;
    maxDistance: number;
    count: number;
    blocks: BotBlockSnapshot[];
  }> {
    const target = this.resolveTarget();
    let result: { blocks: BotBlockSnapshot[]; count: number; origin: Point3 | null };
    if (target === "bot") {
      result = this.bots.findBlocks(query);
    } else if (target === "session") {
      result = await this.sessions.findBlocks(query);
    } else {
      throw noActiveSessionError();
    }
    return {
      source: target,
      username: this.targetUsername(target),
      origin: result.origin,
      maxDistance: query.maxDistance,
      count: result.count,
      blocks: result.blocks,
    };
  }

  async getEntity(entityId: number): Promise<{
    source: "bot" | "session";
    username: string;
    entityId: number;
    found: boolean;
    entity: BotEntitySnapshot | null;
  }> {
    const target = this.resolveTarget();
    if (!Number.isInteger(entityId)) {
      throw new BotError(
        "invalid_entity_id",
        "Invalid entity id",
        "The entity id must be an integer.",
        "Call get_entities to list nearby entity ids.",
      );
    }
    let entity: BotEntitySnapshot | null;
    if (target === "bot") {
      entity = this.bots.getEntity(entityId);
    } else if (target === "session") {
      entity = await this.sessions.getEntity(entityId);
    } else {
      throw noActiveSessionError();
    }
    return {
      source: target,
      username: this.targetUsername(target),
      entityId,
      found: entity !== null,
      entity,
    };
  }

  /**
   * Live-view status for whichever source owns the window. An active bot or
   * proxied session wins; a retained terminal bot session reports its error.
   */
  getLiveViewStatus(): LiveViewStatus {
    if (this.bots.hasActiveBot()) {
      return this.bots.getLiveViewStatus() ?? createIdleLiveViewStatus();
    }
    const session = this.sessions.getLiveViewStatus();
    if (session) return session;
    if (this.bots.hasSession()) {
      return this.bots.getLiveViewStatus() ?? createIdleLiveViewStatus();
    }
    return createIdleLiveViewStatus();
  }

  /** Render one JPEG frame for the live viewer from the active bot or proxied session. */
  async renderLiveFrame(input: LiveFrameInput): Promise<LiveFrameRenderOutcome> {
    const initial = this.getLiveViewStatus();
    const notReady = nonReadyLiveOutcome(initial);
    if (notReady) return notReady;
    try {
      const frame =
        initial.source === "bot"
          ? await this.bots.renderLiveFrame(input)
          : await this.sessions.renderLiveFrame(input);
      return { status: "frame", frame, live: this.getLiveViewStatus() };
    } catch (error) {
      const message = errorMessage(error);
      const live = this.getLiveViewStatus();
      return nonReadyLiveOutcome(live, message) ?? { status: "error", live, message };
    }
  }

  getRenderInfo(): Promise<RenderInfo> {
    return this.renderer.getRenderInfo();
  }

  installRenderAssets(): Promise<InstallAssetsResult> {
    return this.renderer.installAssets();
  }

  captureScreenshot(input: ScreenshotInput): Promise<ScreenshotResult> {
    const target = this.resolveTarget();
    if (target === "bot") return this.bots.captureScreenshot(input);
    if (target === "session") return this.sessions.captureScreenshot(input);
    return Promise.reject(noActiveSessionError());
  }

  capturePanorama(input: PanoramaInput): Promise<PanoramaResult> {
    const target = this.resolveTarget();
    if (target === "bot") return this.bots.capturePanorama(input);
    if (target === "session") return this.sessions.capturePanorama(input);
    return Promise.reject(noActiveSessionError());
  }

  async chat(
    message: string,
    whisperTo?: string,
  ): Promise<{ message: string; whisperTo: string | null }> {
    const target = this.resolveTarget();
    if (target === "bot") return this.bots.chat(message, whisperTo);
    if (target === "session") return this.sessions.chat(message, whisperTo);
    throw noActiveSessionError();
  }

  async look(input: BotLookInput): Promise<{
    rotation: {
      yawRadians: number;
      pitchRadians: number;
      yawDegrees: number;
      pitchDegrees: number;
    };
  }> {
    const target = this.resolveTarget();
    if (target === "bot") return this.bots.look(input);
    if (target === "session") return { rotation: await this.sessions.look(input) };
    throw noActiveSessionError();
  }

  async setControl(
    control: string,
    state: boolean,
    durationMs?: number,
  ): Promise<{ controls: BotControlName[] }> {
    const target = this.resolveTarget();
    if (target === "bot") return this.bots.setControl(control, state, durationMs);
    if (target === "session") {
      return { controls: await this.sessions.setControl(control, state, durationMs) };
    }
    throw noActiveSessionError();
  }

  async walkTo(
    input: BotWalkInput,
  ): Promise<{ username: string; position: BotSnapshot["bot"]["position"] } & BotWalkResult> {
    const target = this.resolveTarget();
    if (target === "bot") return this.bots.walkTo(input);
    if (target === "session") {
      const result = await this.sessions.walkTo(input);
      return {
        username: this.sessions.getSnapshot().username ?? "Session",
        position: this.sessions.getSnapshot().position,
        ...result,
      };
    }
    throw noActiveSessionError();
  }

  async follow(
    input: BotFollowInput,
  ): Promise<{ username: string; position: BotSnapshot["bot"]["position"] } & BotFollowResult> {
    const target = this.resolveTarget();
    if (target === "bot") return this.bots.follow(input);
    if (target === "session") {
      const result = await this.sessions.follow(input);
      return {
        username: this.sessions.getSnapshot().username ?? "Session",
        position: this.sessions.getSnapshot().position,
        ...result,
      };
    }
    throw noActiveSessionError();
  }

  async stopNavigation(): Promise<
    {
      controls: BotControlName[];
      position: BotSnapshot["bot"]["position"];
    } & BotStopResult
  > {
    const target = this.resolveTarget();
    if (target === "bot") return this.bots.stopNavigation();
    if (target === "session") {
      const result = await this.sessions.stopNavigation();
      return {
        controls: this.sessions.getControls(),
        position: this.sessions.getSnapshot().position,
        ...result,
      };
    }
    throw noActiveSessionError();
  }

  async selectSlot(slot: number): Promise<{
    source: "bot" | "session";
    username: string;
    selectedSlot: number;
    heldItem: BotItemStack | null;
  }> {
    const target = this.resolveTarget();
    if (target === "bot") {
      return { source: "bot", ...this.bots.selectSlot(slot) };
    }
    if (target === "session") {
      const result = await this.sessions.selectSlot(slot);
      return { source: "session", username: this.targetUsername("session"), ...result };
    }
    throw noActiveSessionError();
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
    click?: Record<string, unknown>;
  }> {
    const target = this.resolveTarget();
    if (target !== "bot" && target !== "session") throw noActiveSessionError();
    const live = await this.liveWindowFor(target).catch(() => null);
    const entry = this.gui.authoritativeWindow(target) ?? this.gui.latestWindow(target, live?.id);
    const baseline = this.packetMonitor.latestSequence;
    const result =
      target === "bot"
        ? await this.bots.clickSlot(slot, mouseButton, mode, overrides)
        : await this.sessions.clickSlot(slot, mouseButton, mode, overrides);
    const outgoing = this.packetMonitor
      .snapshot(target)
      .filter(
        (event) =>
          event.sequence > baseline &&
          event.direction === "outgoing" &&
          event.name === "window_click",
      )
      .at(-1);
    const packet = result.packet
      ? {
          name: result.packet.name,
          params: toJsonSafe(result.packet.params) as Record<string, unknown>,
        }
      : outgoing
        ? {
            name: outgoing.name,
            params: toJsonSafe(outgoing.data) as Record<string, unknown>,
          }
        : undefined;
    const click = this.formatClickInfo(packet?.params ?? null, {
      windowId: live?.id ?? entry?.windowId ?? 0,
      stateId: entry?.stateId ?? live?.stateId ?? 0,
      slot,
      mouseButton,
      mode,
      ...(overrides !== undefined ? { overrides } : {}),
      cursorItem: live?.cursorItem ?? null,
    });
    return {
      ...result,
      ...(packet ? { packet } : {}),
      click,
    };
  }

  async closeWindow(): Promise<{ closed: boolean }> {
    const target = this.resolveTarget();
    if (target === "bot") return this.bots.closeWindow();
    if (target === "session") return this.sessions.closeWindow();
    throw noActiveSessionError();
  }

  async performItemUse(input: UseItemInput): Promise<{
    source: "bot" | "session";
    username: string;
    hand: ItemHand;
    action: ItemUseAction;
    using: boolean;
    durationMs: number | null;
  }> {
    const target = this.resolveTarget();
    if (target === "bot") {
      return { source: "bot", ...this.bots.performItemUse(input) };
    }
    if (target === "session") {
      const result = await this.sessions.performItemUse(input);
      return { source: "session", username: this.targetUsername("session"), ...result };
    }
    throw noActiveSessionError();
  }

  async interactBlock(input: InteractBlockInput): Promise<{
    source: "bot" | "session";
    username: string;
    position: Point3;
    face: BlockFace;
    hand: ItemHand;
    block: BotBlockSnapshot;
    interacted: true;
  }> {
    const target = this.resolveTarget();
    if (target === "bot") {
      return { source: "bot", ...(await this.bots.interactBlock(input)) };
    }
    if (target === "session") {
      const result = await this.sessions.interactBlock(input);
      return { source: "session", username: this.targetUsername("session"), ...result };
    }
    throw noActiveSessionError();
  }

  async placeBlock(input: PlaceBlockInput): Promise<{
    source: "bot" | "session";
    username: string;
    position: Point3;
    supportPosition: Point3;
    against: BlockFace;
    face: BlockFace;
    hand: ItemHand;
    support: BotBlockSnapshot;
    sent: true;
  }> {
    const target = this.resolveTarget();
    if (target === "bot") {
      return { source: "bot", ...(await this.bots.placeBlock(input)) };
    }
    if (target === "session") {
      const result = await this.sessions.placeBlock(input);
      return { source: "session", username: this.targetUsername("session"), ...result };
    }
    throw noActiveSessionError();
  }

  async breakBlock(input: BreakBlockInput): Promise<{
    source: "bot" | "session";
    username: string;
    position: Point3;
    face: BlockFace;
    block: BotBlockSnapshot;
    sent: true;
    waitedMs: number;
  }> {
    const target = this.resolveTarget();
    if (target === "bot") {
      return { source: "bot", ...(await this.bots.breakBlock(input)) };
    }
    if (target === "session") {
      const result = await this.sessions.breakBlock(input);
      return { source: "session", username: this.targetUsername("session"), ...result };
    }
    throw noActiveSessionError();
  }

  async attackEntity(entityId: number): Promise<{
    source: "bot" | "session";
    username: string;
    entityId: number;
    entity: BotEntitySnapshot | null;
    sent: true;
  }> {
    const target = this.resolveTarget();
    if (target === "bot") {
      return { source: "bot", ...this.bots.attackEntity(entityId) };
    }
    if (target === "session") {
      const result = await this.sessions.attackEntity(entityId);
      return { source: "session", username: this.targetUsername("session"), ...result };
    }
    throw noActiveSessionError();
  }

  async interactEntity(
    entityId: number,
    hand: ItemHand,
  ): Promise<{
    source: "bot" | "session";
    username: string;
    entityId: number;
    hand: ItemHand;
    entity: BotEntitySnapshot | null;
    sent: true;
  }> {
    const target = this.resolveTarget();
    if (target === "bot") {
      return { source: "bot", ...(await this.bots.interactEntity(entityId, hand)) };
    }
    if (target === "session") {
      const result = await this.sessions.interactEntity(entityId, hand);
      return { source: "session", username: this.targetUsername("session"), ...result };
    }
    throw noActiveSessionError();
  }

  async respawn(input: RespawnInput): Promise<{
    source: "bot" | "session";
    username: string;
    sent: boolean;
    aliveBefore: boolean;
  }> {
    const target = this.resolveTarget();
    if (target === "bot") {
      return { source: "bot", ...this.bots.respawn(input.force) };
    }
    if (target === "session") {
      const result = await this.sessions.respawn(input.force);
      return { source: "session", username: this.targetUsername("session"), ...result };
    }
    throw noActiveSessionError();
  }

  /** Version of the active live session, used for packet syntax validation. */
  getActiveVersion(): string | null {
    const target = this.resolveLiveTarget();
    if (target === "bot") {
      const info = this.bots.getActiveBot();
      return info?.version ?? info?.requestedVersion ?? null;
    }
    if (target === "session") {
      return this.sessions.getSnapshot().version;
    }
    return null;
  }

  async sendPacket(
    name: string,
    data: Record<string, unknown>,
  ): Promise<{
    source: "bot" | "session";
    username: string;
    name: string;
    sent: true;
    version: string;
    packetId: number;
    validated: true;
    warnings: string[];
  }> {
    const target = this.resolveTarget();
    if (!target) throw noActiveSessionError();
    const version = this.getActiveVersion();
    if (!version) {
      throw new BotError(
        "session_version_unavailable",
        "Session version unavailable",
        "Cheese could not determine the active session's Minecraft version for packet validation.",
        "Wait for the session to connect, then check get_state.",
      );
    }
    const validation = validatePacketData({
      version,
      state: "play",
      direction: "outgoing",
      name,
      data,
    });
    if (!validation.ok || validation.packetId === null) {
      throw new BotError(
        "invalid_packet_syntax",
        "Invalid packet syntax",
        validation.errors.join(" ") || `Packet "${name}" did not pass syntax validation.`,
        "Call get_syntax_packet for this packet and version, fix the reported errors, or use send_unsafe_packet to bypass validation.",
        {
          version,
          packet: validation.name,
          errors: validation.errors,
          warnings: validation.warnings,
          ...(validation.suggestions ? { suggestions: validation.suggestions } : {}),
        },
      );
    }
    const result =
      target === "bot"
        ? { source: "bot" as const, ...this.bots.sendPlayPacket(validation.name, validation.data) }
        : {
            source: "session" as const,
            username: this.targetUsername("session"),
            ...(await this.sessions.sendPlayPacket(validation.name, validation.data)),
          };
    return {
      ...result,
      version,
      packetId: validation.packetId,
      validated: true,
      warnings: [
        ...validation.warnings,
        "Raw packet sent to the live server; syntax validation cannot guarantee the server will accept or safely handle it.",
      ],
    };
  }

  async sendUnsafePacket(
    name: string,
    data: Record<string, unknown>,
  ): Promise<{
    source: "bot" | "session";
    username: string;
    name: string;
    sent: true;
    validated: false;
  }> {
    const target = this.resolveTarget();
    if (target === "bot") {
      return {
        source: "bot",
        ...this.bots.sendPlayPacket(name, data),
        validated: false,
      };
    }
    if (target === "session") {
      const result = await this.sessions.sendPlayPacket(name, data);
      return {
        source: "session",
        username: this.targetUsername("session"),
        ...result,
        validated: false,
      };
    }
    throw noActiveSessionError();
  }

  async sendUnsafeRawPacket(raw: Buffer): Promise<{
    source: "bot" | "session";
    username: string;
    name: string;
    sent: true;
    validated: false;
    raw: true;
    rawBytes: number;
    rawHex: string;
  }> {
    const target = this.resolveTarget();
    if (target === "bot") {
      return {
        source: "bot",
        ...this.bots.sendPlayRawPacket(raw),
        validated: false,
        raw: true,
      };
    }
    if (target === "session") {
      const result = await this.sessions.sendPlayRawPacket(raw);
      return {
        source: "session",
        username: this.targetUsername("session"),
        ...result,
        validated: false,
        raw: true,
      };
    }
    throw noActiveSessionError();
  }

  async injectClientPacket(
    name: string,
    data: Record<string, unknown>,
  ): Promise<{
    source: "session";
    username: string;
    name: string;
    sent: true;
    version: string;
    packetId: number;
    validated: true;
    warnings: string[];
  }> {
    const target = this.resolveLiveTarget();
    if (target !== "session") {
      throw new BotError(
        "proxied_session_required",
        "Proxied session required",
        "Clientbound injection writes a synthetic packet to the local Minecraft client, so a proxied session must be active.",
        "Connect a Minecraft client through the Cheese proxy; launched Mineflayer bots have no local client to inject into.",
      );
    }
    const version = this.getActiveVersion();
    if (!version) {
      throw new BotError(
        "session_version_unavailable",
        "Session version unavailable",
        "Cheese could not determine the active session's Minecraft version for packet validation.",
        "Wait for the session to connect, then check get_state.",
      );
    }
    const validation = validatePacketData({
      version,
      state: "play",
      direction: "incoming",
      name,
      data,
    });
    if (!validation.ok || validation.packetId === null) {
      throw new BotError(
        "invalid_packet_syntax",
        "Invalid packet syntax",
        validation.errors.join(" ") || `Packet "${name}" did not pass syntax validation.`,
        "Call get_syntax_packet with direction incoming and validate_packet with direction incoming, fix the reported errors, or check the active version.",
        {
          version,
          packet: validation.name,
          direction: "incoming",
          errors: validation.errors,
          warnings: validation.warnings,
          ...(validation.suggestions ? { suggestions: validation.suggestions } : {}),
        },
      );
    }
    const result = await this.sessions.injectClientPacket(validation.name, validation.data);
    return {
      source: "session",
      username: this.targetUsername("session"),
      ...result,
      version,
      packetId: validation.packetId,
      validated: true,
      warnings: [
        ...validation.warnings,
        "Synthetic clientbound packet injected into the local Minecraft client only; the server did not send it and may not know about resulting client state.",
      ],
    };
  }

  async sendPacketSequence(input: SendPacketSequenceInput): Promise<{
    source: SessionPacketSource;
    username: string;
    version: string;
    ok: boolean;
    total: number;
    sent: number;
    failed: number;
    skipped: number;
    waitedMs: number;
    warnings: string[];
    steps: Array<{
      index: number;
      name: string;
      delayMs: number;
      status: "sent" | "failed" | "skipped";
      sent: boolean;
      packetId: number | null;
      warnings: string[];
      error?: { code?: string; title?: string; message: string; hint?: string };
      reason?: string;
    }>;
  }> {
    const target = this.resolveTarget();
    if (!target) throw noActiveSessionError();
    const version = this.getActiveVersion();
    if (!version) {
      throw new BotError(
        "session_version_unavailable",
        "Session version unavailable",
        "Cheese could not determine the active session's Minecraft version for packet validation.",
        "Wait for the session to connect, then check get_state.",
      );
    }
    const preflight = input.packets.map((step, index) => {
      const validation = validatePacketData({
        version,
        state: "play",
        direction: "outgoing",
        name: step.name,
        data: step.data,
      });
      return { index, step, validation };
    });
    const failures = preflight
      .filter((entry) => !entry.validation.ok || entry.validation.packetId === null)
      .map((entry) => ({
        index: entry.index,
        name: entry.validation.name,
        errors: entry.validation.errors,
        warnings: entry.validation.warnings,
        ...(entry.validation.suggestions ? { suggestions: entry.validation.suggestions } : {}),
      }));
    if (failures.length > 0) {
      throw new BotError(
        "invalid_packet_syntax",
        "Invalid packet sequence syntax",
        `Packet sequence validation failed for ${failures.length} of ${input.packets.length} step(s); no packets were sent.`,
        "Call validate_packet or get_syntax_packet for each step, fix the reported errors, or use send_unsafe_packet for individual unchecked sends.",
        { version, sent: 0, failures },
      );
    }
    const username = this.targetUsername(target);
    const startedAt = Date.now();
    const steps: Array<{
      index: number;
      name: string;
      delayMs: number;
      status: "sent" | "failed" | "skipped";
      sent: boolean;
      packetId: number | null;
      warnings: string[];
      error?: { code?: string; title?: string; message: string; hint?: string };
      reason?: string;
    }> = [];
    let sent = 0;
    let failed = 0;
    let skipped = 0;
    let stopped = false;
    for (const entry of preflight) {
      const { index, step, validation } = entry;
      const delayMs = Math.max(0, Math.trunc(step.delayMs ?? 0));
      const base = {
        index,
        name: validation.name,
        delayMs,
        packetId: validation.packetId,
        warnings: validation.warnings,
      };
      if (stopped) {
        skipped += 1;
        steps.push({
          ...base,
          status: "skipped",
          sent: false,
          reason: "Skipped because an earlier step failed and stop_on_error is true.",
        });
        continue;
      }
      if (delayMs > 0) {
        await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
      }
      try {
        if (target === "bot") {
          this.bots.sendPlayPacket(validation.name, validation.data);
        } else {
          await this.sessions.sendPlayPacket(validation.name, validation.data);
        }
        sent += 1;
        steps.push({ ...base, status: "sent", sent: true });
      } catch (error) {
        failed += 1;
        steps.push({
          ...base,
          status: "failed",
          sent: false,
          error: describeSequenceError(error),
        });
        if (input.stopOnError) stopped = true;
      }
    }
    return {
      source: target,
      username,
      version,
      ok: failed === 0,
      total: steps.length,
      sent,
      failed,
      skipped,
      waitedMs: Math.max(0, Date.now() - startedAt),
      warnings: [
        "Raw packet sequence sent to the live server; syntax validation cannot guarantee the server will accept or safely handle each step.",
      ],
      steps,
    };
  }

  async waitForPacket(input: PacketWaitInput): Promise<{
    source: SessionPacketSource;
    found: boolean;
    timedOut: boolean;
    cancelled: boolean;
    waitedMs: number;
    count: number;
    packets: Array<Record<string, unknown>>;
    latestSequence: number;
  }> {
    const source = this.requirePacketSource();
    const predicate = buildPacketQueryPredicate(input);
    const result = await this.packetMonitor.waitForMatch(source, predicate, {
      count: input.count,
      timeoutMs: input.timeoutMs,
      lookbackMs: input.lookbackMs,
    });
    return {
      source,
      found: !result.timedOut && !result.cancelled && result.packets.length >= input.count,
      timedOut: result.timedOut,
      cancelled: result.cancelled,
      waitedMs: result.waitedMs,
      count: result.packets.length,
      packets: result.packets.map((event) =>
        serializePacketEvent(event, input.includeData, input.includeRawHex),
      ),
      latestSequence: result.latestSequence,
    };
  }

  getSessionPackets(input: SessionPacketListInput): {
    source: SessionPacketSource | null;
    total: number;
    latestSequence: number;
    order: "newest" | "oldest";
    limit: number;
    packets: Array<Record<string, unknown>>;
  } {
    const source = this.resolveLiveTarget();
    if (!source) {
      return {
        source: null,
        total: 0,
        latestSequence: this.packetMonitor.latestSequence,
        order: input.order,
        limit: input.limit,
        packets: [],
      };
    }
    const predicate = buildPacketQueryPredicate(input);
    const matching = this.packetMonitor.snapshot(source).filter((event) => {
      if (input.afterSequence !== undefined && event.sequence <= input.afterSequence) return false;
      if (input.sinceMs !== undefined && event.timestamp < input.sinceMs) return false;
      return predicate(event);
    });
    const ordered =
      input.order === "newest"
        ? [...matching].sort((left, right) => right.sequence - left.sequence)
        : [...matching].sort((left, right) => left.sequence - right.sequence);
    const limit = Math.max(1, Math.trunc(input.limit));
    return {
      source,
      total: ordered.length,
      latestSequence: this.packetMonitor.latestSequence,
      order: input.order,
      limit,
      packets: ordered
        .slice(0, limit)
        .map((event) => serializePacketEvent(event, input.includeData, input.includeRawHex)),
    };
  }

  clearSessionPackets(): {
    source: SessionPacketSource | null;
    cleared: number;
    latestSequence: number;
  } {
    const source = this.resolveLiveTarget();
    if (!source) {
      return {
        source: null,
        cleared: 0,
        latestSequence: this.packetMonitor.latestSequence,
      };
    }
    return {
      source,
      cleared: this.packetMonitor.clearEvents(source),
      latestSequence: this.packetMonitor.latestSequence,
    };
  }

  async waitForChat(input: ChatWaitInput): Promise<{
    source: SessionPacketSource;
    found: boolean;
    timedOut: boolean;
    cancelled: boolean;
    waitedMs: number;
    alreadyMatched: boolean;
    negative: boolean;
    quiet?: boolean;
    count: number;
    messages: BotChatMessage[];
    latestId: number;
  }> {
    const source = this.requirePacketSource();
    const initialLive = await this.readLiveState(source, () => this.chatStateFor(source));
    const initial = initialLive.status === "ready" ? initialLive.value : emptyChatState();
    const baseline =
      input.afterId ??
      (input.includeExisting || initialLive.status !== "ready"
        ? 0
        : latestChatId(initial.messages));
    const predicate = buildChatPredicate({
      afterId: baseline,
      ...(input.channel !== undefined ? { channel: input.channel } : {}),
      ...(input.sender !== undefined ? { sender: input.sender } : {}),
      ...(input.contains !== undefined ? { contains: input.contains } : {}),
      ...(input.regex !== undefined ? { regex: input.regex } : {}),
      caseSensitive: input.caseSensitive,
    });
    const initialMatches = initial.messages.filter(predicate);
    const alreadyMatched = initialLive.status === "ready" && initialMatches.length >= input.count;
    let latestId = latestChatId(initial.messages);
    let latestMatches = initialMatches;
    if (input.negative === true) {
      const outcome = await waitForCondition<BotChatMessage[]>({
        timeoutMs: input.timeoutMs,
        read: async () => {
          const live = await this.readLiveState(source, () => this.chatStateFor(source));
          if (live.status === "ended") {
            return { done: false, cancelled: true, value: latestMatches };
          }
          if (live.status === "pending") {
            return { done: false, value: latestMatches };
          }
          latestId = latestChatId(live.value.messages);
          latestMatches = live.value.messages.filter(predicate);
          return { done: latestMatches.length >= input.count, value: latestMatches };
        },
      });
      const quiet = outcome.timedOut && !outcome.cancelled;
      return {
        source,
        found: quiet,
        timedOut: false,
        cancelled: outcome.cancelled,
        waitedMs: outcome.waitedMs,
        alreadyMatched: false,
        negative: true,
        quiet,
        count: latestMatches.length,
        messages: latestMatches,
        latestId,
      };
    }
    const outcome = await waitForCondition<BotChatMessage[]>({
      timeoutMs: input.timeoutMs,
      read: async () => {
        const live = await this.readLiveState(source, () => this.chatStateFor(source));
        if (live.status === "ended") {
          return { done: false, cancelled: true, value: latestMatches };
        }
        if (live.status === "pending") {
          return { done: false, value: latestMatches };
        }
        latestId = latestChatId(live.value.messages);
        latestMatches = live.value.messages.filter(predicate);
        return { done: latestMatches.length >= input.count, value: latestMatches };
      },
    });
    const messages = outcome.value;
    return {
      source,
      found: outcome.matched,
      timedOut: outcome.timedOut,
      cancelled: outcome.cancelled,
      waitedMs: outcome.waitedMs,
      alreadyMatched,
      negative: false,
      count: messages.length,
      messages,
      latestId,
    };
  }

  async waitForWindow(input: WindowWaitInput): Promise<{
    source: SessionPacketSource;
    found: boolean;
    timedOut: boolean;
    cancelled: boolean;
    waitedMs: number;
    expect: WindowWaitInput["expect"];
    alreadyMatched: boolean;
    open: boolean;
    window: BotWindowSnapshot | null;
  }> {
    const source = this.requirePacketSource();
    if (input.slotEmpty === true && input.slot === undefined) {
      throw new BotError(
        "invalid_window_query",
        "Slot is required",
        "slot_empty requires slot so Cheese knows which slot to watch.",
      );
    }
    if (input.slotEmpty === true && input.item !== undefined) {
      throw new BotError(
        "invalid_window_query",
        "Conflicting slot filters",
        "Pass either item or slot_empty, not both.",
      );
    }
    const filter: WindowFilter = {
      ...(input.windowId !== undefined ? { windowId: input.windowId } : {}),
      ...(input.type !== undefined ? { type: input.type } : {}),
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.slot !== undefined ? { slot: input.slot } : {}),
      ...(input.slotEmpty !== undefined ? { slotEmpty: input.slotEmpty } : {}),
      ...(input.item !== undefined ? { item: input.item } : {}),
    };
    const hasFilters =
      filter.windowId !== undefined ||
      filter.type !== undefined ||
      filter.title !== undefined ||
      filter.slot !== undefined ||
      filter.item !== undefined ||
      filter.slotEmpty !== undefined;
    const initialLive = await this.readLiveState(source, () => this.windowFor(source));
    let lastWindow: BotWindowSnapshot | null =
      initialLive.status === "ready" ? initialLive.value : null;
    let baselineReady = initialLive.status === "ready";
    let initialFingerprint = baselineReady ? JSON.stringify(lastWindow) : "";
    const matchesReady = (current: BotWindowSnapshot | null): boolean => {
      if (input.expect === "closed") return current === null;
      if (input.expect === "changed") {
        if (!baselineReady) return false;
        const changed = JSON.stringify(current) !== initialFingerprint;
        if (!changed) return false;
        return current === null ? !hasFilters : windowMatchesFilter(current, filter);
      }
      return windowMatchesFilter(current, filter);
    };
    const alreadyMatched = initialLive.status === "ready" && matchesReady(lastWindow);
    const outcome = await waitForCondition<BotWindowSnapshot | null>({
      timeoutMs: input.timeoutMs,
      read: async () => {
        const live = await this.readLiveState(source, () => this.windowFor(source));
        if (live.status === "ended") {
          return { done: false, cancelled: true, value: lastWindow };
        }
        if (live.status === "pending") {
          return { done: false, value: lastWindow };
        }
        const current = live.value;
        if (!baselineReady) {
          baselineReady = true;
          initialFingerprint = JSON.stringify(current);
          lastWindow = current;
          if (input.expect === "changed") return { done: false, value: current };
          return { done: matchesReady(current), value: current };
        }
        lastWindow = current;
        return { done: matchesReady(current), value: current };
      },
    });
    return {
      source,
      found: outcome.matched,
      timedOut: outcome.timedOut,
      cancelled: outcome.cancelled,
      waitedMs: outcome.waitedMs,
      expect: input.expect,
      alreadyMatched,
      open: outcome.value !== null,
      window: outcome.value,
    };
  }

  async waitForScoreboard(input: ScoreboardWaitInput): Promise<{
    source: SessionPacketSource;
    found: boolean;
    timedOut: boolean;
    cancelled: boolean;
    waitedMs: number;
    expect: ScoreboardWaitInput["expect"];
    alreadyMatched: boolean;
    scoreboard: BotScoreboardState;
    matching: ReturnType<typeof matchingScoreboards>;
  }> {
    const source = this.requirePacketSource();
    const filter = {
      position: input.position,
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.contains !== undefined ? { contains: input.contains } : {}),
    };
    const hasFilters = input.title !== undefined || input.contains !== undefined;
    const initialLive = await this.readLiveState(source, () => this.scoreboardFor(source));
    let lastState = initialLive.status === "ready" ? initialLive.value : emptyScoreboard();
    let baselineReady = initialLive.status === "ready";
    let initialFingerprint = baselineReady ? scoreboardFingerprint(lastState, input.position) : "";
    const evaluate = (state: BotScoreboardState): boolean => {
      const entries = matchingScoreboards(state, filter);
      if (input.expect === "present") return entries.length > 0;
      if (input.expect === "absent") return entries.length === 0;
      if (!baselineReady) return false;
      const changed = scoreboardFingerprint(state, input.position) !== initialFingerprint;
      return changed && (!hasFilters || entries.length > 0);
    };
    const alreadyMatched = initialLive.status === "ready" && evaluate(lastState);
    const outcome = await waitForCondition<BotScoreboardState>({
      timeoutMs: input.timeoutMs,
      read: async () => {
        const live = await this.readLiveState(source, () => this.scoreboardFor(source));
        if (live.status === "ended") {
          return { done: false, cancelled: true, value: lastState };
        }
        if (live.status === "pending") {
          return { done: false, value: lastState };
        }
        const state = live.value;
        if (!baselineReady) {
          baselineReady = true;
          initialFingerprint = scoreboardFingerprint(state, input.position);
          lastState = state;
          if (input.expect === "changed") return { done: false, value: state };
          return { done: evaluate(state), value: state };
        }
        lastState = state;
        return { done: evaluate(state), value: state };
      },
    });
    return {
      source,
      found: outcome.matched,
      timedOut: outcome.timedOut,
      cancelled: outcome.cancelled,
      waitedMs: outcome.waitedMs,
      expect: input.expect,
      alreadyMatched,
      scoreboard: outcome.value,
      matching: matchingScoreboards(outcome.value, filter),
    };
  }

  async waitForEntity(input: EntityWaitInput): Promise<{
    source: SessionPacketSource;
    found: boolean;
    timedOut: boolean;
    cancelled: boolean;
    waitedMs: number;
    expect: EntityWaitInput["expect"];
    alreadyMatched: boolean;
    total: number;
    count: number;
    entities: BotEntitySnapshot[];
  }> {
    const source = this.requirePacketSource();
    const filter: EntityWaitFilter = {
      maxDistance: input.maxDistance,
      ...(input.entityId !== undefined ? { entityId: input.entityId } : {}),
      ...(input.username !== undefined ? { username: input.username } : {}),
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.category !== undefined ? { category: input.category } : {}),
    };
    const hasEntityFilter =
      input.entityId !== undefined ||
      input.username !== undefined ||
      input.name !== undefined ||
      input.category !== undefined;
    const fetchMatches = () => this.entityMatchesFor(source, filter);
    const initialLive = await this.readLiveState(source, fetchMatches);
    let lastEntities: BotEntitySnapshot[] =
      initialLive.status === "ready" ? initialLive.value.entities : [];
    let baselineReady = initialLive.status === "ready";
    let initialFingerprint = baselineReady ? entityWaitFingerprint(lastEntities) : "";
    const evaluate = (entities: BotEntitySnapshot[]): boolean => {
      if (input.expect === "present") return entities.length > 0;
      if (input.expect === "absent") return entities.length === 0;
      if (!baselineReady) return false;
      const changed = entityWaitFingerprint(entities) !== initialFingerprint;
      return changed && (!hasEntityFilter || entities.length > 0);
    };
    const alreadyMatched = initialLive.status === "ready" && evaluate(lastEntities);
    const outcome = await waitForCondition<BotEntitySnapshot[]>({
      timeoutMs: input.timeoutMs,
      read: async () => {
        const live = await this.readLiveState(source, fetchMatches);
        if (live.status === "ended") {
          return { done: false, cancelled: true, value: lastEntities };
        }
        if (live.status === "pending") {
          return { done: false, value: lastEntities };
        }
        const entities = live.value.entities;
        if (!baselineReady) {
          baselineReady = true;
          initialFingerprint = entityWaitFingerprint(entities);
          lastEntities = entities;
          if (input.expect === "changed") return { done: false, value: entities };
          return { done: evaluate(entities), value: entities };
        }
        lastEntities = entities;
        return { done: evaluate(entities), value: entities };
      },
    });
    const visible = outcome.value.slice(0, 50);
    return {
      source,
      found: outcome.matched,
      timedOut: outcome.timedOut,
      cancelled: outcome.cancelled,
      waitedMs: outcome.waitedMs,
      expect: input.expect,
      alreadyMatched,
      total: outcome.value.length,
      count: visible.length,
      entities: visible,
    };
  }

  async waitForBlock(input: BlockWaitInput): Promise<{
    source: SessionPacketSource;
    found: boolean;
    timedOut: boolean;
    cancelled: boolean;
    waitedMs: number;
    expect: BlockWaitInput["expect"];
    alreadyMatched: boolean;
    position: Point3;
    loaded: boolean;
    block: BotBlockSnapshot | null;
  }> {
    const source = this.requirePacketSource();
    if (input.expect !== "changed" && !input.block) {
      throw new BotError(
        "invalid_block_query",
        "Block filter is required",
        "expect=is and expect=not require a block name/display-name filter.",
        "Pass block, or use expect=changed to wait for any block-state update.",
      );
    }
    const position: Point3 = {
      x: Math.trunc(input.position.x),
      y: Math.trunc(input.position.y),
      z: Math.trunc(input.position.z),
    };
    const fetchBlock = () => this.blockFor(source, position);
    const initialLive = await this.readLiveState(source, fetchBlock);
    const empty: BotBlockAtResult = { loaded: false, block: null };
    let lastResult: BotBlockAtResult = initialLive.status === "ready" ? initialLive.value : empty;
    let baselineReady = initialLive.status === "ready";
    let initialFingerprint = baselineReady ? blockFingerprint(lastResult) : "";
    const evaluate = (result: BotBlockAtResult): boolean => {
      if (input.expect === "changed") {
        if (!baselineReady) return false;
        return blockFingerprint(result) !== initialFingerprint;
      }
      const block = result.loaded ? result.block : null;
      const matches = block !== null && blockMatchesName(block, input.block ?? "");
      return input.expect === "is" ? matches : !matches;
    };
    const alreadyMatched = initialLive.status === "ready" && evaluate(lastResult);
    const outcome = await waitForCondition<BotBlockAtResult>({
      timeoutMs: input.timeoutMs,
      read: async () => {
        const live = await this.readLiveState(source, fetchBlock);
        if (live.status === "ended") {
          return { done: false, cancelled: true, value: lastResult };
        }
        if (live.status === "pending") {
          return { done: false, value: lastResult };
        }
        const result = live.value;
        if (!baselineReady) {
          baselineReady = true;
          initialFingerprint = blockFingerprint(result);
          lastResult = result;
          if (input.expect === "changed") return { done: false, value: result };
          return { done: evaluate(result), value: result };
        }
        lastResult = result;
        return { done: evaluate(result), value: result };
      },
    });
    return {
      source,
      found: outcome.matched,
      timedOut: outcome.timedOut,
      cancelled: outcome.cancelled,
      waitedMs: outcome.waitedMs,
      expect: input.expect,
      alreadyMatched,
      position,
      loaded: outcome.value.loaded,
      block: outcome.value.block,
    };
  }

  async clickSlotAndWait(input: ClickSlotAndWaitInput): Promise<Record<string, unknown>> {
    const source = this.requirePacketSource();
    const beforeLiveRaw = await this.windowFor(source).catch(() => null);
    const beforeLive = this.attachWindowMetadata(beforeLiveRaw, source);
    const beforeEntry =
      this.gui.authoritativeWindow(source) ?? this.gui.latestWindow(source, beforeLive?.id);
    const beforeWindow = beforeEntry?.open ? beforeEntry.window : null;
    const targetWindowId = beforeWindow?.id ?? beforeLive?.id ?? null;
    const baselineSequence = this.packetMonitor.latestSequence;
    const startedAt = Date.now();
    const outcomeNames = new Set([
      "open_window",
      "open_horse_window",
      "window_items",
      "set_slot",
      "set_cursor_item",
      "close_window",
      "show_dialog",
      "clear_dialog",
      "system_chat",
      "chat",
      "player_chat",
      "profileless_chat",
      "chat_message",
      "action_bar",
    ]);
    const predicate = (event: SessionPacketEvent): boolean => {
      if (event.source !== source || event.direction !== "incoming") return false;
      if (event.state !== "play" && event.name !== "show_dialog" && event.name !== "clear_dialog") {
        return false;
      }
      if (!outcomeNames.has(event.name)) return false;
      if (targetWindowId !== null && (event.name === "window_items" || event.name === "set_slot")) {
        const data = event.data as Record<string, unknown> | undefined;
        const eventWindowId = typeof data?.windowId === "number" ? Math.trunc(data.windowId) : null;
        if (eventWindowId !== null && eventWindowId !== targetWindowId && eventWindowId !== 0) {
          return false;
        }
      }
      return true;
    };
    const waitPromise = this.packetMonitor.waitForMatch(source, predicate, {
      count: 1,
      timeoutMs: input.timeoutMs,
      lookbackMs: 0,
      sinceSequence: baselineSequence,
    });
    const clickResult = await this.clickSlot(
      input.slot,
      input.mouseButton,
      input.mode,
      input.overrides,
    );
    const first = await waitPromise;
    const packets: SessionPacketEvent[] = [...first.packets];
    let lastSequence = packets.at(-1)?.sequence ?? baselineSequence;
    if (!first.timedOut && !first.cancelled && input.settleMs > 0) {
      const started = Date.now();
      for (;;) {
        const remaining = input.timeoutMs - (Date.now() - started);
        if (remaining <= 0) break;
        const next = await this.packetMonitor.waitForMatch(source, predicate, {
          count: 1,
          timeoutMs: Math.min(input.settleMs, remaining),
          lookbackMs: 0,
          sinceSequence: lastSequence,
        });
        if (next.cancelled || next.packets.length === 0) break;
        packets.push(...next.packets);
        lastSequence = next.packets.at(-1)?.sequence ?? lastSequence;
      }
    }
    const outgoingClick = this.packetMonitor
      .snapshot(source)
      .filter(
        (event) =>
          event.sequence > baselineSequence &&
          event.direction === "outgoing" &&
          event.name === "window_click",
      )
      .at(-1);
    const clickPacket =
      clickResult.packet ??
      (outgoingClick
        ? { name: outgoingClick.name, params: outgoingClick.data as Record<string, unknown> }
        : null);
    const click = this.formatClickInfo(
      clickPacket ? (toJsonSafe(clickPacket.params) as Record<string, unknown>) : null,
      {
        windowId: beforeLive?.id ?? beforeWindow?.id ?? 0,
        stateId: beforeWindow?.stateId ?? beforeEntry?.stateId ?? 0,
        slot: input.slot,
        mouseButton: input.mouseButton,
        mode: input.mode,
        overrides: input.overrides,
        cursorItem: beforeLive?.cursorItem ?? null,
      },
    );
    const afterLiveRaw = await this.windowFor(source).catch(() => null);
    const afterLive = this.attachWindowMetadata(afterLiveRaw, source);
    const afterEntry =
      this.gui.authoritativeWindow(source) ?? this.gui.latestWindow(source, afterLive?.id);
    const afterWindow = afterEntry?.open ? afterEntry.window : null;
    const beforeSnapshot = this.buildSnapshotView(beforeEntry, beforeWindow ?? beforeLive);
    const afterSnapshot = this.buildSnapshotView(afterEntry, afterWindow ?? afterLive);
    const diff = diffWindowSnapshots(
      beforeWindow ?? beforeLive,
      afterWindow ?? afterLive,
      beforeWindow !== null || beforeLive !== null,
      afterEntry ? afterEntry.open : afterWindow !== null || afterLive !== null,
    );
    const packetNames = packets.map((event) => event.name);
    const chatPackets = packets.filter((event) =>
      [
        "system_chat",
        "chat",
        "player_chat",
        "profileless_chat",
        "chat_message",
        "action_bar",
      ].includes(event.name),
    );
    const beforeStateId = beforeWindow?.stateId ?? beforeEntry?.stateId ?? click.stateId ?? null;
    const afterStateId = afterWindow?.stateId ?? afterEntry?.stateId ?? null;
    const stateIdAdvanced =
      typeof beforeStateId === "number" &&
      typeof afterStateId === "number" &&
      afterStateId > beforeStateId;
    const hasWindowOpen = packetNames.some(
      (name) => name === "open_window" || name === "open_horse_window",
    );
    const hasClose = packetNames.includes("close_window");
    const hasWindowItems = packetNames.includes("window_items");
    const hasSlotUpdate = packetNames.some(
      (name) => name === "set_slot" || name === "set_cursor_item",
    );
    const afterWindowId = afterEntry?.windowId ?? afterWindow?.id ?? afterLive?.id ?? null;
    let outcome:
      | "accepted"
      | "rejected_resynced"
      | "same_window_update"
      | "window_changed"
      | "window_closed"
      | "chat_response"
      | "timeout" = "timeout";
    let accepted = false;
    let rejected = false;
    let resynced = false;
    let sameWindowUpdate = false;
    if (packets.length === 0) {
      outcome = first.cancelled ? "timeout" : "timeout";
    } else if (hasClose) {
      outcome = "window_closed";
      accepted = true;
    } else if (
      hasWindowOpen &&
      afterWindowId !== null &&
      targetWindowId !== null &&
      afterWindowId !== targetWindowId
    ) {
      outcome = "window_changed";
      accepted = true;
    } else if (hasWindowItems) {
      if (afterWindowId !== null && targetWindowId !== null && afterWindowId !== targetWindowId) {
        outcome = "window_changed";
        accepted = true;
      } else if (
        (stateIdAdvanced || diff.slots.length > 0 || diff.cursor.changed || diff.title.changed) &&
        !(
          typeof beforeStateId === "number" &&
          typeof afterStateId === "number" &&
          afterStateId <= beforeStateId &&
          diff.slots.length === 0
        )
      ) {
        outcome = "same_window_update";
        accepted = true;
        sameWindowUpdate = true;
      } else {
        outcome = "rejected_resynced";
        rejected = true;
        resynced = true;
      }
    } else if (hasSlotUpdate) {
      outcome = "accepted";
      accepted = true;
    } else if (chatPackets.length > 0 && packets.every((event) => chatPackets.includes(event))) {
      outcome = "chat_response";
      rejected = true;
    } else if (diff.changed) {
      outcome = "same_window_update";
      accepted = true;
      sameWindowUpdate = true;
    } else if (packets.length > 0) {
      outcome = "accepted";
      accepted = true;
    }
    return {
      source,
      timedOut: outcome === "timeout",
      cancelled: first.cancelled,
      waitedMs: Math.max(0, Date.now() - startedAt),
      click,
      outcome,
      accepted,
      rejected,
      resynced,
      sameWindowUpdate,
      stateIdBefore: beforeStateId,
      stateIdAfter: afterStateId,
      stateIdAdvanced,
      before: beforeSnapshot,
      after: afterSnapshot,
      changes: diff,
      serverPackets: packets.map((event) => this.serializeWaitEvent(event, true, false)),
      chat: chatPackets.map((event) => this.serializeWaitEvent(event, true, false)),
      latestSequence: this.packetMonitor.latestSequence,
    };
  }

  async waitForWindowSettle(input: WindowSettleInput): Promise<Record<string, unknown>> {
    const source = this.requirePacketSource();
    const startedAt = Date.now();
    const filter: WindowFilter = {
      ...(input.windowId !== undefined ? { windowId: input.windowId } : {}),
      ...(input.type !== undefined ? { type: input.type } : {}),
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.slot !== undefined ? { slot: input.slot } : {}),
      ...(input.slotEmpty !== undefined ? { slotEmpty: input.slotEmpty } : {}),
      ...(input.item !== undefined ? { item: input.item } : {}),
    };
    const hasPredicate =
      input.windowId !== undefined ||
      input.type !== undefined ||
      input.title !== undefined ||
      input.slot !== undefined ||
      input.slotEmpty !== undefined ||
      input.item !== undefined;
    const initialLive = await this.readLiveState(source, () => this.windowFor(source));
    let lastLiveWindow: BotWindowSnapshot | null =
      initialLive.status === "ready" ? this.attachWindowMetadata(initialLive.value, source) : null;
    let lastWindow: BotWindowSnapshot | null =
      this.gui.authoritativeWindow(source)?.window ?? lastLiveWindow;
    let lastFingerprint = this.combinedWindowFingerprint(source, lastLiveWindow);
    let lastChangeAt = startedAt;
    let cancelled = false;
    let matched = false;
    let settled = false;
    let timedOut = false;
    for (;;) {
      const live = await this.readLiveState(source, () => this.windowFor(source));
      if (live.status === "ended") {
        cancelled = true;
        break;
      }
      if (live.status === "ready") {
        lastLiveWindow = this.attachWindowMetadata(live.value, source);
        const authoritative = this.gui.authoritativeWindow(source)?.window ?? null;
        lastWindow = authoritative ?? lastLiveWindow;
        const fingerprint = this.combinedWindowFingerprint(source, lastLiveWindow);
        if (fingerprint !== lastFingerprint) {
          lastFingerprint = fingerprint;
          lastChangeAt = Date.now();
        }
        if (hasPredicate) {
          const matchedWindow =
            (authoritative && windowMatchesFilter(authoritative, filter) ? authoritative : null) ??
            (lastLiveWindow && windowMatchesFilter(lastLiveWindow, filter) ? lastLiveWindow : null);
          if (matchedWindow) {
            matched = true;
            settled = true;
            lastWindow = matchedWindow;
            break;
          }
        }
      }
      const now = Date.now();
      if (now - lastChangeAt >= input.quietMs) {
        settled = true;
        break;
      }
      if (now - startedAt >= input.timeoutMs) {
        timedOut = true;
        break;
      }
      await new Promise<void>((resolve) =>
        setTimeout(resolve, Math.min(20, Math.max(1, input.timeoutMs - (Date.now() - startedAt)))),
      );
    }
    const finalEntry =
      this.gui.authoritativeWindow(source) ??
      this.gui.latestWindow(source, lastWindow?.id ?? lastLiveWindow?.id);
    return {
      source,
      found: settled,
      settled,
      timedOut,
      cancelled,
      matched,
      waitedMs: Math.max(0, Date.now() - startedAt),
      quietMs: input.quietMs,
      lastChangeAgoMs: Math.max(0, Date.now() - lastChangeAt),
      open: lastWindow !== null,
      window: lastWindow,
      liveWindow: lastLiveWindow,
      stateId: finalEntry?.stateId ?? lastWindow?.stateId ?? null,
      authoritativeWindow: finalEntry?.open ? finalEntry.window : (lastWindow ?? null),
      snapshot: finalEntry,
    };
  }

  getWindowHistory(input: WindowHistoryInput): Record<string, unknown> {
    const source = this.requirePacketSource();
    const history = this.gui.windowHistory(source, {
      ...(input.windowId !== undefined ? { windowId: input.windowId } : {}),
      limit: input.limit,
      order: input.order,
      ...(input.sinceMs !== undefined ? { sinceMs: input.sinceMs } : {}),
    });
    return {
      ...history,
      snapshots: input.includeItems
        ? history.snapshots
        : history.snapshots.map((entry) => ({
            ...entry,
            slots: [],
            containerItems: [],
            playerItems: [],
          })),
    };
  }

  diffWindow(input: WindowDiffInput): Record<string, unknown> {
    const source = this.requirePacketSource();
    let before: FormattedWindowHistoryEntry | null = null;
    let after: FormattedWindowHistoryEntry | null = null;
    if (input.fromSnapshotId !== undefined || input.fromSequence !== undefined) {
      before = this.gui.findHistoryEntry(source, {
        ...(input.fromSnapshotId !== undefined ? { snapshotId: input.fromSnapshotId } : {}),
        ...(input.fromSequence !== undefined ? { sequence: input.fromSequence } : {}),
      });
    }
    if (input.toSnapshotId !== undefined || input.toSequence !== undefined) {
      after = this.gui.findHistoryEntry(source, {
        ...(input.toSnapshotId !== undefined ? { snapshotId: input.toSnapshotId } : {}),
        ...(input.toSequence !== undefined ? { sequence: input.toSequence } : {}),
      });
    }
    if (!before || !after) {
      const entries = this.gui.windowHistory(source, {
        ...(input.windowId !== undefined ? { windowId: input.windowId } : {}),
        limit: 400,
        order: "oldest",
      }).snapshots;
      if (!before) before = entries[0] ?? null;
      if (!after) after = entries.at(-1) ?? null;
    }
    if (!before || !after) {
      throw new BotError(
        "window_snapshot_not_found",
        "Window snapshot not found",
        "Cheese could not resolve both window snapshots to diff.",
        "Call get_window_history to list snapshotId values, or let the window update to create snapshots.",
      );
    }
    const diff = diffWindowSnapshots(before.window, after.window, before.open, after.open);
    return {
      source,
      found: true,
      from: {
        snapshotId: before.snapshotId,
        sequence: before.sequence,
        timestamp: before.timestamp,
        windowId: before.windowId,
        open: before.open,
        stateId: before.stateId,
      },
      to: {
        snapshotId: after.snapshotId,
        sequence: after.sequence,
        timestamp: after.timestamp,
        windowId: after.windowId,
        open: after.open,
        stateId: after.stateId,
      },
      ...diff,
      diff,
    };
  }

  async snapshotWindow(input: SnapshotWindowInput): Promise<Record<string, unknown>> {
    const source = this.requirePacketSource();
    const liveWindowRaw = await this.windowFor(source);
    const liveWindow =
      this.gui.authoritativeWindow(source)?.window ??
      this.attachWindowMetadata(liveWindowRaw, source);
    const inventory = await this.getInventory({ includeEmpty: true });
    const scoreboard = await this.scoreboardFor(source);
    const snapshot = this.actionSnapshots.create({
      timestamp: Date.now(),
      sequence: this.packetMonitor.latestSequence,
      source,
      label: input.label ?? null,
      windowOpen: liveWindow !== null,
      stateId: liveWindow?.stateId ?? null,
      window: liveWindow,
      inventory: {
        ...inventory,
      },
      cursorItem: liveWindow?.cursorItem ?? inventory.cursorItem,
      scoreboard,
    });
    return { snapshotId: snapshot.id, ...snapshot };
  }

  diffSnapshot(input: DiffSnapshotInput): Record<string, unknown> {
    const after =
      input.toId !== undefined
        ? this.actionSnapshots.get(input.toId)
        : this.actionSnapshots.latest();
    const before =
      input.fromId !== undefined
        ? this.actionSnapshots.get(input.fromId)
        : this.actionSnapshots.previousOf(input.toId);
    if (!before || !after) {
      throw new BotError(
        "window_snapshot_not_found",
        "Action snapshot not found",
        "Cheese could not resolve both snapshot_window snapshots to diff.",
        "Call snapshot_window before and after the action, then pass from_id and to_id.",
      );
    }
    const diff = diffActionSnapshots(before, after);
    return {
      found: true,
      ...diff,
      inventoryChanges: diff.inventory.slots,
      windowChanges: diff.window.slots,
      cursorChanged: diff.cursor.changed,
      scoreboardChanged: diff.scoreboard.changed,
      diff,
    };
  }

  async sendPacketAndWait(input: SendPacketWaitInput): Promise<Record<string, unknown>> {
    const source = this.requirePacketSource();
    const baselineSequence = this.packetMonitor.latestSequence;
    const expects = new Set(input.expect);
    const categoryNames: Record<string, Set<string>> = {
      window: new Set([
        "open_window",
        "open_horse_window",
        "window_items",
        "set_slot",
        "set_cursor_item",
        "close_window",
      ]),
      slot: new Set(["window_items", "set_slot"]),
      dialog: new Set(["show_dialog", "clear_dialog"]),
      chat: new Set([
        "system_chat",
        "chat",
        "player_chat",
        "profileless_chat",
        "chat_message",
        "action_bar",
      ]),
      scoreboard: new Set([
        "scoreboard_objective",
        "scoreboard_score",
        "scoreboard_display_objective",
        "reset_score",
      ]),
    };
    const waitNames = input.waitNames ?? [];
    const direction = input.waitDirection ?? "incoming";
    const waitRegex = input.waitRegex ? compileRegex(input.waitRegex, false) : null;
    const predicate = (event: SessionPacketEvent): boolean => {
      if (event.source !== source || event.direction !== direction) return false;
      if (waitNames.length > 0 && !waitNames.some((name) => matchesTextQuery(event.name, name))) {
        return false;
      }
      let categoryMatched = expects.has("any") || expects.has("packet");
      if (!categoryMatched) {
        for (const category of Object.keys(categoryNames)) {
          if (expects.has(category as never) && categoryNames[category]?.has(event.name)) {
            categoryMatched = true;
            break;
          }
        }
      }
      if (!categoryMatched) return false;
      if (input.waitContains || waitRegex) {
        const text = JSON.stringify(toJsonSafe(event.data)) ?? "";
        if (input.waitContains && !matchesOptionalText(text, input.waitContains, false)) {
          return false;
        }
        if (waitRegex) {
          waitRegex.lastIndex = 0;
          if (!waitRegex.test(text)) return false;
        }
      }
      return true;
    };
    const waitPromise = this.packetMonitor.waitForMatch(source, predicate, {
      count: 1,
      timeoutMs: input.timeoutMs,
      lookbackMs: 0,
      sinceSequence: baselineSequence,
    });
    const sent = await this.sendPacket(input.name, input.data);
    const first = await waitPromise;
    const packets: SessionPacketEvent[] = [...first.packets];
    let lastSequence = packets.at(-1)?.sequence ?? baselineSequence;
    if (!first.timedOut && !first.cancelled && input.settleMs > 0) {
      const started = Date.now();
      for (;;) {
        const remaining = input.timeoutMs - (Date.now() - started);
        if (remaining <= 0) break;
        const next = await this.packetMonitor.waitForMatch(source, predicate, {
          count: 1,
          timeoutMs: Math.min(input.settleMs, remaining),
          lookbackMs: 0,
          sinceSequence: lastSequence,
        });
        if (next.cancelled || next.packets.length === 0) break;
        packets.push(...next.packets);
        lastSequence = next.packets.at(-1)?.sequence ?? lastSequence;
      }
    }
    const afterLive = await this.windowFor(source).catch(() => null);
    return {
      source,
      sent: true,
      packetName: sent.name,
      validation: sent,
      found: packets.length > 0,
      timedOut: first.timedOut && packets.length === 0,
      cancelled: first.cancelled,
      waitedMs: first.waitedMs,
      expect: input.expect,
      matched: [
        ...new Set(
          packets.flatMap((event) => {
            const matchedCategories = Object.entries(categoryNames)
              .filter(([, names]) => names.has(event.name))
              .map(([category]) => category);
            return [event.name, ...matchedCategories];
          }),
        ),
      ],
      count: packets.length,
      packets: packets.map((event) =>
        this.serializeWaitEvent(event, input.includeData, input.includeRawHex),
      ),
      window: this.attachWindowMetadata(afterLive, source),
      latestSequence: this.packetMonitor.latestSequence,
    };
  }

  async describeWindow(): Promise<Record<string, unknown>> {
    const source = this.requirePacketSource();
    const live = await this.windowFor(source).catch(() => null);
    const entry = this.gui.authoritativeWindow(source) ?? this.gui.latestWindow(source, live?.id);
    const window = entry?.open ? entry.window : this.attachWindowMetadata(live, source);
    if (!window) {
      return {
        source,
        open: false,
        windowId: null,
        type: null,
        title: null,
        stateId: null,
        containerItems: [],
        playerItems: [],
        clickableSlots: [],
        cursorItem: null,
        authoritativeWindow: entry?.open ? entry.window : null,
      };
    }
    const containerEntries = listWindowItems(window, "container").map((entryItem) => ({
      ...entryItem,
      item: describeItemSemantics(entryItem.item),
    }));
    const playerEntries = listWindowItems(window, "player").map((entryItem) => ({
      ...entryItem,
      item: describeItemSemantics(entryItem.item),
    }));
    return {
      source,
      open: true,
      windowId: window.id,
      type: window.type,
      title: window.title,
      titleMotd: window.titleMotd,
      stateId: window.stateId ?? null,
      snapshotId: window.snapshotId ?? null,
      ranges: {
        container: {
          start: 0,
          end: window.inventoryStart,
          count: window.containerSlots,
        },
        player: {
          start: window.inventoryStart,
          end: window.inventoryEnd,
          count: Math.max(0, window.inventoryEnd - window.inventoryStart),
        },
        hotbar: {
          start: window.hotbarStart,
          end: window.hotbarStart + 9,
          count: 9,
        },
      },
      containerSlots: window.containerSlots,
      inventoryStart: window.inventoryStart,
      inventoryEnd: window.inventoryEnd,
      hotbarStart: window.hotbarStart,
      containerItems: containerEntries,
      playerItems: playerEntries,
      clickableSlots: containerEntries.map((entryItem) => entryItem.slot),
      cursorItem: window.cursorItem
        ? describeItemSemantics(withItemIndices(window.cursorItem, window, -1) ?? window.cursorItem)
        : null,
    };
  }

  async findInWindow(input: FindInWindowInput): Promise<Record<string, unknown>> {
    const source = this.requirePacketSource();
    const live = await this.windowFor(source).catch(() => null);
    const entry = this.gui.authoritativeWindow(source) ?? this.gui.latestWindow(source, live?.id);
    const window = entry?.open ? entry.window : this.attachWindowMetadata(live, source);
    if (!window) {
      return { source, open: false, windowId: null, title: null, total: 0, count: 0, matches: [] };
    }
    const entries = listWindowItems(window, input.region);
    const matches: Array<Record<string, unknown>> = [];
    let totalMatches = 0;
    for (const entryItem of entries) {
      const item = entryItem.item;
      const reasons: string[] = [];
      if (input.query && !itemMatchesText(item, input.query)) continue;
      if (input.query) reasons.push("query");
      if (input.name) {
        const haystack = `${item.name}\n${item.displayName}\n${item.customName ?? ""}`;
        if (!matchesTextQuery(haystack, input.name)) continue;
        reasons.push("name");
      }
      if (input.lore && !itemMatchesLore(item, input.lore)) continue;
      if (input.lore) reasons.push("lore");
      if (input.pdcKey && !itemMatchesPdcKey(item, input.pdcKey)) continue;
      if (input.pdcKey) reasons.push("pdc_key");
      if (input.pdcValue) {
        const haystack = `${flattenSearchText(item.pdc)}\n${flattenSearchText(item.customData)}`;
        if (!matchesTextQuery(haystack, input.pdcValue)) continue;
        reasons.push("pdc_value");
      }
      totalMatches += 1;
      if (matches.length >= input.limit) continue;
      matches.push({
        slot: entryItem.slot,
        region: entryItem.slot < window.inventoryStart ? "container" : "player",
        ...(entryItem.inventorySlot !== undefined
          ? { inventorySlot: entryItem.inventorySlot }
          : {}),
        windowSlot: entryItem.slot,
        item: describeItemSemantics(item),
        matchReasons: reasons,
      });
    }
    return {
      source,
      open: true,
      windowId: window.id,
      title: window.title,
      stateId: window.stateId ?? null,
      total: totalMatches,
      count: matches.length,
      matches,
    };
  }

  async getDialog(): Promise<Record<string, unknown>> {
    const source = this.requirePacketSource();
    let liveView: unknown = null;
    try {
      const hud = await this.getHud();
      liveView = hud.hud.dialog ?? null;
    } catch {
      liveView = null;
    }
    const current =
      this.gui.currentDialog(source) ??
      (liveView ? this.gui.fallbackDialog(source, liveView) : null);
    const mostRecent =
      current ??
      this.gui.lastDialog(source) ??
      (liveView ? this.gui.fallbackDialog(source, liveView) : null);
    const selected = current ?? mostRecent;
    const serialize = (record: DialogRecord | null) =>
      record
        ? {
            open: record.open,
            view: record.view,
            title: record.view.title,
            titleMotd: record.view.titleMotd,
            body: record.view.body,
            inputs: record.view.inputs,
            inputKeys: record.inputKeys,
            actions: record.actions,
            exitAction: record.exitAction,
            actionIds: record.actionIds,
            labels: record.labels,
            raw: toJsonSafe(record.raw),
            timestamp: record.timestamp,
            sequence: record.sequence,
          }
        : null;
    return {
      source,
      open: current !== null,
      current: serialize(current),
      mostRecent: serialize(mostRecent),
      dialog: selected?.view ?? null,
      title: selected?.view.title ?? null,
      titleMotd: selected?.view.titleMotd ?? null,
      body: selected?.view.body ?? [],
      inputs: selected?.view.inputs ?? [],
      inputKeys: selected?.inputKeys ?? [],
      actions: selected?.actions ?? [],
      exitAction: selected?.exitAction ?? null,
      actionIds: selected?.actionIds ?? [],
      labels: selected?.labels ?? [],
      timestamp: selected?.timestamp ?? null,
      sequence: selected?.sequence ?? null,
    };
  }

  async submitDialog(input: DialogSubmitInput): Promise<Record<string, unknown>> {
    const source = this.requirePacketSource();
    const dialog = await this.getDialog();
    const current = this.gui.currentDialog(source);
    const allActions: DialogActionRecord[] = [...((dialog.actions as DialogActionRecord[]) ?? [])];
    const exitAction = (dialog.exitAction as DialogActionRecord | null) ?? null;
    let action: DialogActionRecord | null = null;
    if (input.buttonIndex !== undefined) {
      action = allActions[input.buttonIndex] ?? null;
    } else if (input.label) {
      action =
        [...allActions, ...(exitAction ? [exitAction] : [])].find((candidate) =>
          matchesTextQuery(candidate.label, input.label ?? ""),
        ) ?? null;
    } else if (input.actionId) {
      action =
        [...allActions, ...(exitAction ? [exitAction] : [])].find(
          (candidate) => candidate.actionId === input.actionId,
        ) ?? null;
    }
    const actionId = input.actionId ?? action?.actionId ?? null;
    if (!actionId) {
      throw new BotError(
        "dialog_action_unavailable",
        "Dialog action is unavailable",
        action
          ? `The dialog action "${action.label}" has no custom action id in the server dialog.`
          : "Cheese could not find a dialog action to submit.",
        "Call get_dialog to inspect action ids and inputs, then pass action_id explicitly.",
      );
    }
    const payload = input.payload !== undefined ? input.payload : action?.payload;
    const packet = buildDialogClickPacket({
      actionId,
      ...(input.inputs !== undefined ? { inputs: input.inputs } : {}),
      ...(payload !== undefined ? { payload } : {}),
    });
    const baselineSequence = this.packetMonitor.latestSequence;
    const outcomeNames = new Set([
      "clear_dialog",
      "show_dialog",
      "open_window",
      "open_horse_window",
      "window_items",
      "set_slot",
      "set_cursor_item",
      "close_window",
      "system_chat",
      "chat",
      "player_chat",
      "profileless_chat",
      "chat_message",
    ]);
    const predicate = (event: SessionPacketEvent): boolean =>
      event.source === source && event.direction === "incoming" && outcomeNames.has(event.name);
    const waitPromise = this.packetMonitor.waitForMatch(source, predicate, {
      count: 1,
      timeoutMs: input.timeoutMs,
      lookbackMs: 0,
      sinceSequence: baselineSequence,
    });
    const sent = await this.sendPacket(packet.name, packet.data);
    const first = await waitPromise;
    const packets: SessionPacketEvent[] = [...first.packets];
    let lastSequence = packets.at(-1)?.sequence ?? baselineSequence;
    if (!first.timedOut && !first.cancelled && input.settleMs > 0) {
      const started = Date.now();
      for (;;) {
        const remaining = input.timeoutMs - (Date.now() - started);
        if (remaining <= 0) break;
        const next = await this.packetMonitor.waitForMatch(source, predicate, {
          count: 1,
          timeoutMs: Math.min(input.settleMs, remaining),
          lookbackMs: 0,
          sinceSequence: lastSequence,
        });
        if (next.cancelled || next.packets.length === 0) break;
        packets.push(...next.packets);
        lastSequence = next.packets.at(-1)?.sequence ?? lastSequence;
      }
    }
    const names = packets.map((event) => event.name);
    let outcome = "timeout";
    if (names.includes("clear_dialog") || names.includes("login") || names.includes("respawn")) {
      outcome = "dialog_closed";
    } else if (names.includes("show_dialog")) {
      outcome = "dialog_replaced";
    } else if (names.some((name) => name === "open_window" || name === "open_horse_window")) {
      outcome = "window_changed";
    } else if (
      names.some(
        (name) => name === "window_items" || name === "set_slot" || name === "set_cursor_item",
      )
    ) {
      outcome = "window_updated";
    } else if (names.includes("close_window")) {
      outcome = "window_closed";
    } else if (packets.length > 0) {
      outcome = "chat_response";
    }
    const afterDialog = this.gui.currentDialog(source);
    return {
      source,
      sent: true,
      packet: { name: packet.name, data: toJsonSafe(packet.data) },
      validation: sent,
      action: action
        ? { index: action.index, kind: action.kind, label: action.label, actionId }
        : { actionId },
      outcome,
      found: packets.length > 0,
      timedOut: first.timedOut && packets.length === 0,
      cancelled: first.cancelled,
      waitedMs: first.waitedMs,
      closed: afterDialog === null,
      beforeDialog: current
        ? {
            title: current.view.title,
            type: current.view.type,
            inputKeys: current.inputKeys,
            actionIds: current.actionIds,
          }
        : null,
      afterDialog: afterDialog
        ? {
            title: afterDialog.view.title,
            type: afterDialog.view.type,
            inputKeys: afterDialog.inputKeys,
            actionIds: afterDialog.actionIds,
          }
        : null,
      packets: packets.map((event) => this.serializeWaitEvent(event, true, false)),
      latestSequence: this.packetMonitor.latestSequence,
    };
  }

  async waitForSlot(input: SlotWaitInput): Promise<Record<string, unknown>> {
    const source = this.requirePacketSource();
    const startedAt = Date.now();
    const initialLive = await this.readLiveState(source, () => this.windowFor(source));
    const baselineWindow =
      initialLive.status === "ready" ? this.attachWindowMetadata(initialLive.value, source) : null;
    const initialAuthoritative = this.gui.authoritativeWindow(source)?.window ?? null;
    const baselineFingerprint = windowFingerprint(baselineWindow);
    const baselineAuthoritativeFingerprint = windowFingerprint(initialAuthoritative);
    let lastWindow = initialAuthoritative ?? baselineWindow;
    let lastMatchedSlot: number | null = null;
    const evaluate = (
      window: BotWindowSnapshot | null,
      expectedBaseline: string,
    ): { matched: boolean; slot: number | null } => {
      if (!window) return { matched: false, slot: null };
      if (input.windowId !== undefined && window.id !== input.windowId) {
        return { matched: false, slot: null };
      }
      if (input.type && !matchesTextQuery(window.type, input.type)) {
        return { matched: false, slot: null };
      }
      if (input.title && !matchesTextQuery(`${window.title}\n${window.titleMotd}`, input.title)) {
        return { matched: false, slot: null };
      }
      if (input.expect === "changed" && windowFingerprint(window) === expectedBaseline) {
        return { matched: false, slot: null };
      }
      if (input.cursorPresent !== undefined) {
        const present = window.cursorItem !== null;
        if (present !== input.cursorPresent) return { matched: false, slot: null };
      }
      if (input.cursorName !== undefined) {
        if (!itemMatchesText(window.cursorItem, input.cursorName)) {
          return { matched: false, slot: null };
        }
      }
      const itemPredicates = (item: BotItemStack | null): boolean => {
        if (input.empty === true) return item === null;
        if (input.empty === false && item === null) return false;
        if (
          input.name !== undefined &&
          !matchesTextQuery(
            `${item?.name ?? ""}\n${item?.displayName ?? ""}\n${item?.customName ?? ""}`,
            input.name,
          )
        ) {
          return false;
        }
        if (input.count !== undefined && (item?.count ?? null) !== input.count) return false;
        if (input.minCount !== undefined && (item?.count ?? 0) < input.minCount) return false;
        if (input.maxCount !== undefined && (item?.count ?? 0) > input.maxCount) return false;
        if (input.lore !== undefined && !itemMatchesLore(item, input.lore)) return false;
        if (input.pdcKey !== undefined && !itemMatchesPdcKey(item, input.pdcKey)) return false;
        if (input.pdcValue !== undefined) {
          const haystack = `${flattenSearchText(item?.pdc)}\n${flattenSearchText(item?.customData)}`;
          if (!matchesTextQuery(haystack, input.pdcValue)) return false;
        }
        return true;
      };
      const hasItemFilter =
        input.empty !== undefined ||
        input.name !== undefined ||
        input.count !== undefined ||
        input.minCount !== undefined ||
        input.maxCount !== undefined ||
        input.lore !== undefined ||
        input.pdcKey !== undefined ||
        input.pdcValue !== undefined;
      if (input.slot !== undefined) {
        const item = window.slots[input.slot] ?? null;
        return { matched: itemPredicates(item), slot: input.slot };
      }
      if (hasItemFilter) {
        for (let slot = 0; slot < window.slots.length; slot += 1) {
          if (itemPredicates(window.slots[slot] ?? null)) {
            return { matched: true, slot };
          }
        }
        return { matched: false, slot: null };
      }
      const hasMenuOrCursorFilter =
        input.windowId !== undefined ||
        input.type !== undefined ||
        input.title !== undefined ||
        input.cursorPresent !== undefined ||
        input.cursorName !== undefined ||
        input.expect === "changed";
      return { matched: hasMenuOrCursorFilter, slot: null };
    };
    let matched = false;
    let timedOut = false;
    let cancelled = false;
    for (;;) {
      const live = await this.readLiveState(source, () => this.windowFor(source));
      if (live.status === "ended") {
        cancelled = true;
        break;
      }
      if (live.status === "ready") {
        const liveAttached = this.attachWindowMetadata(live.value, source);
        const authoritative = this.gui.authoritativeWindow(source)?.window ?? null;
        lastWindow = authoritative ?? liveAttached;
        const candidates: Array<{ window: BotWindowSnapshot | null; baseline: string }> = [
          ...(authoritative
            ? [{ window: authoritative, baseline: baselineAuthoritativeFingerprint }]
            : []),
          { window: liveAttached, baseline: baselineFingerprint },
        ];
        let matchedNow = false;
        for (const candidate of candidates) {
          const result = evaluate(candidate.window, candidate.baseline);
          if (result.matched) {
            matched = true;
            lastMatchedSlot = result.slot;
            lastWindow = candidate.window;
            matchedNow = true;
            break;
          }
        }
        if (matchedNow) break;
      }
      const elapsed = Date.now() - startedAt;
      if (elapsed >= input.timeoutMs) {
        timedOut = true;
        break;
      }
      await new Promise<void>((resolve) =>
        setTimeout(resolve, Math.min(25, Math.max(1, input.timeoutMs - elapsed))),
      );
    }
    const entry =
      this.gui.authoritativeWindow(source) ?? this.gui.latestWindow(source, lastWindow?.id);
    return {
      source,
      found: matched,
      timedOut,
      cancelled,
      waitedMs: Math.max(0, Date.now() - startedAt),
      matchedSlot: lastMatchedSlot,
      open: lastWindow !== null,
      window: lastWindow,
      stateId: entry?.stateId ?? lastWindow?.stateId ?? null,
      authoritativeWindow: entry?.open ? entry.window : (lastWindow ?? null),
      snapshot: entry,
      latestSequence: this.packetMonitor.latestSequence,
    };
  }

  async waitForChatRegex(input: ChatRegexWaitInput): Promise<Record<string, unknown>> {
    const source = this.requirePacketSource();
    const regex = compileRegex(input.pattern, input.caseSensitive);
    if (!regex) {
      throw new BotError("invalid_regex", "Invalid regular expression", "Pattern is empty.");
    }
    const initialLive = await this.readLiveState(source, () => this.chatStateFor(source));
    const initial = initialLive.status === "ready" ? initialLive.value : emptyChatState();
    const baseline =
      input.afterId ??
      (input.includeExisting || initialLive.status !== "ready"
        ? 0
        : latestChatId(initial.messages));
    const matches = (message: BotChatMessage): boolean => {
      if (message.id <= baseline) return false;
      if (input.channel && message.channel !== input.channel) return false;
      if (input.sender && !matchesTextQuery(message.sender ?? "", input.sender)) return false;
      regex.lastIndex = 0;
      return regex.test(`${message.text}\n${message.motd}`);
    };
    let latestId = latestChatId(initial.messages);
    let latestMatches = initial.messages.filter(matches);
    if (input.negative) {
      const outcome = await waitForCondition<BotChatMessage[]>({
        timeoutMs: input.timeoutMs,
        read: async () => {
          const live = await this.readLiveState(source, () => this.chatStateFor(source));
          if (live.status === "ended")
            return { done: false, cancelled: true, value: latestMatches };
          if (live.status === "pending") return { done: false, value: latestMatches };
          latestId = latestChatId(live.value.messages);
          latestMatches = live.value.messages.filter(matches);
          return { done: latestMatches.length >= input.count, value: latestMatches };
        },
      });
      const quiet = outcome.timedOut && !outcome.cancelled;
      return {
        source,
        pattern: input.pattern,
        negative: true,
        found: quiet,
        timedOut: false,
        cancelled: outcome.cancelled,
        quiet,
        waitedMs: outcome.waitedMs,
        count: latestMatches.length,
        messages: latestMatches,
        latestId,
      };
    }
    const outcome = await waitForCondition<BotChatMessage[]>({
      timeoutMs: input.timeoutMs,
      read: async () => {
        const live = await this.readLiveState(source, () => this.chatStateFor(source));
        if (live.status === "ended") return { done: false, cancelled: true, value: latestMatches };
        if (live.status === "pending") return { done: false, value: latestMatches };
        latestId = latestChatId(live.value.messages);
        latestMatches = live.value.messages.filter(matches);
        return { done: latestMatches.length >= input.count, value: latestMatches };
      },
    });
    return {
      source,
      pattern: input.pattern,
      negative: false,
      found: outcome.matched,
      timedOut: outcome.timedOut,
      cancelled: outcome.cancelled,
      waitedMs: outcome.waitedMs,
      count: outcome.value.length,
      messages: outcome.value,
      latestId,
    };
  }

  async collectChatUntil(input: CollectChatInput): Promise<Record<string, unknown>> {
    const source = this.requirePacketSource();
    const initialLive = await this.readLiveState(source, () => this.chatStateFor(source));
    const initial = initialLive.status === "ready" ? initialLive.value : emptyChatState();
    const baseline =
      input.afterId ??
      (input.includeExisting || initialLive.status !== "ready"
        ? 0
        : latestChatId(initial.messages));
    const predicate = buildChatPredicate({
      afterId: baseline,
      ...(input.channel !== undefined ? { channel: input.channel } : {}),
      ...(input.sender !== undefined ? { sender: input.sender } : {}),
      ...(input.contains !== undefined ? { contains: input.contains } : {}),
      ...(input.regex !== undefined ? { regex: input.regex } : {}),
      caseSensitive: input.caseSensitive,
    });
    const stopContains = input.untilContains;
    const stopRegex = input.untilRegex ? compileRegex(input.untilRegex, input.caseSensitive) : null;
    const matchesStop = (message: BotChatMessage): boolean => {
      if (!stopContains && !stopRegex) return false;
      const text = `${message.text}\n${message.motd}`;
      if (stopContains && matchesOptionalText(text, stopContains, input.caseSensitive)) {
        return true;
      }
      if (stopRegex) {
        stopRegex.lastIndex = 0;
        if (stopRegex.test(text)) return true;
      }
      return false;
    };
    const startedAt = Date.now();
    let latestId = latestChatId(initial.messages);
    let collected: BotChatMessage[] = [];
    let stopped = false;
    let stoppedBy: string | null = null;
    let timedOut = false;
    let cancelled = false;
    for (;;) {
      const live = await this.readLiveState(source, () => this.chatStateFor(source));
      if (live.status === "ended") {
        cancelled = true;
        break;
      }
      if (live.status === "ready") {
        latestId = latestChatId(live.value.messages);
        const newMessages = live.value.messages.filter((message) => message.id > baseline);
        collected = newMessages.filter(predicate);
        const stopMessage = newMessages.find(matchesStop);
        if (stopMessage) {
          if (
            !collected.some((message) => message.id === stopMessage.id) &&
            predicate(stopMessage)
          ) {
            collected = [...collected, stopMessage].sort((left, right) => left.id - right.id);
          }
          stopped = true;
          stoppedBy = "until";
          break;
        }
        if (input.maxCount !== undefined && collected.length >= input.maxCount) {
          collected = collected.slice(0, input.maxCount);
          stopped = true;
          stoppedBy = "max_count";
          break;
        }
      }
      const elapsed = Date.now() - startedAt;
      if (elapsed >= input.timeoutMs) {
        timedOut = true;
        break;
      }
      await new Promise<void>((resolve) =>
        setTimeout(resolve, Math.min(25, Math.max(1, input.timeoutMs - elapsed))),
      );
    }
    return {
      source,
      found: collected.length > 0,
      timedOut,
      cancelled,
      stopped,
      stoppedBy,
      waitedMs: Math.max(0, Date.now() - startedAt),
      count: collected.length,
      messages: collected,
      latestId,
    };
  }

  getWindowEvents(input: WindowEventsInput): Record<string, unknown> {
    const source = this.requirePacketSource();
    const events = this.gui.events(source, {
      ...(input.sinceSequence !== undefined ? { sinceSequence: input.sinceSequence } : {}),
      ...(input.sinceMs !== undefined ? { sinceMs: input.sinceMs } : {}),
      ...(input.windowId !== undefined ? { windowId: input.windowId } : {}),
      ...(input.names !== undefined ? { names: input.names } : {}),
      ...(input.categories !== undefined ? { categories: input.categories } : {}),
      limit: input.limit,
      order: input.order,
    });
    return {
      source,
      total: events.length,
      count: events.length,
      order: input.order,
      events: events.map((event) => ({ ...event, data: toJsonSafe(event.data) })),
      latestSequence: this.packetMonitor.latestSequence,
    };
  }

  getActionTimeline(input: WindowEventsInput): Record<string, unknown> {
    const source = this.requirePacketSource();
    const timeline = this.gui.actionTimeline(source, {
      ...(input.sinceSequence !== undefined ? { sinceSequence: input.sinceSequence } : {}),
      ...(input.sinceMs !== undefined ? { sinceMs: input.sinceMs } : {}),
      ...(input.windowId !== undefined ? { windowId: input.windowId } : {}),
      ...(input.names !== undefined ? { names: input.names } : {}),
      limit: input.limit,
      order: input.order,
    });
    return {
      source,
      total: timeline.events.length,
      count: timeline.events.length,
      events: timeline.events.map((event) => ({ ...event, data: toJsonSafe(event.data) })),
      actions: timeline.actions,
      latestSequence: this.packetMonitor.latestSequence,
    };
  }

  startCapture(input: CaptureFilterInput & { label?: string }): Record<string, unknown> {
    const source = input.source ?? this.resolveLiveTarget() ?? undefined;
    return this.gui.startCapture({
      ...input,
      ...(source !== undefined ? { source } : {}),
    });
  }

  stopCapture(captureId?: string): Record<string, unknown> {
    return this.gui.stopCapture(captureId);
  }

  getCapture(captureId?: string, options: CaptureListOptions = {}): Record<string, unknown> {
    return this.gui.getCapture(captureId, options);
  }

  private async liveWindowFor(target: SessionPacketSource): Promise<BotWindowSnapshot | null> {
    return this.windowFor(target);
  }

  private combinedWindowFingerprint(
    source: SessionPacketSource,
    liveWindow: BotWindowSnapshot | null,
  ): string {
    const authoritative = this.gui.authoritativeWindow(source)?.window ?? null;
    return `${windowFingerprint(liveWindow)}\u0000${windowFingerprint(authoritative)}`;
  }

  private attachWindowMetadata(
    window: BotWindowSnapshot | null,
    source: SessionPacketSource,
  ): BotWindowSnapshot | null {
    if (!window) return null;
    const entry = this.gui.latestWindow(source, window.id);
    if (!entry) return window;
    return {
      ...window,
      stateId: entry.stateId,
      timestamp: entry.timestamp,
      sequence: entry.sequence,
      source,
      snapshotId: entry.snapshotId,
    };
  }

  private mergeInventoryWithWindow(
    inventory: BotInventorySnapshot,
    openWindow: BotWindowSnapshot | null,
  ): {
    inventory: BotInventorySnapshot;
    playerSlots: Array<{
      inventorySlot: number;
      windowSlot: number | null;
      item: BotItemStack | null;
    }>;
    windowPlayerSlots: Array<{
      windowSlot: number;
      inventorySlot: number;
      item: BotItemStack;
    }>;
    metadata: {
      openWindowId: number | null;
      windowOpen: boolean;
      mergedFromWindow: boolean;
      stateId: number | null;
    };
  } {
    const slots: Array<BotItemStack | null> = [...inventory.slots];
    while (slots.length < 46) slots.push(null);
    let mergedFromWindow = false;
    let windowHasPlayerSection = false;
    if (openWindow && openWindow.id !== 0) {
      const playerStart = openWindow.inventoryStart;
      if (openWindow.slots.length > playerStart) {
        windowHasPlayerSection = true;
        mergedFromWindow = true;
      }
    }
    for (let inventorySlot = 0; inventorySlot < 46; inventorySlot += 1) {
      let windowSlot: number | null = null;
      if (openWindow && openWindow.id !== 0) {
        windowSlot = windowSlotForInventoryIndex(openWindow, inventorySlot);
        if (windowSlot !== null && windowHasPlayerSection && windowSlot < openWindow.slots.length) {
          slots[inventorySlot] = openWindow.slots[windowSlot] ?? null;
        }
      } else {
        windowSlot = inventorySlot;
      }
      const item = slots[inventorySlot];
      slots[inventorySlot] = item
        ? {
            ...item,
            slot: inventorySlot,
            inventorySlot,
            windowSlot:
              openWindow && openWindow.id !== 0
                ? windowSlotForInventoryIndex(openWindow, inventorySlot)
                : inventorySlot,
          }
        : null;
    }
    const selectedSlot = inventory.selectedSlot;
    const hotbarStart = inventory.hotbarStart;
    const main = slots.slice(
      inventory.inventoryStart,
      Math.max(inventory.inventoryStart, hotbarStart),
    );
    const hotbar = slots.slice(hotbarStart, hotbarStart + 9);
    const heldItem = hotbar[selectedSlot] ?? inventory.heldItem ?? null;
    const cursorItem = openWindow ? (openWindow.cursorItem ?? null) : inventory.cursorItem;
    const mergedInventory: BotInventorySnapshot = {
      ...inventory,
      slots,
      main,
      hotbar,
      heldItem,
      cursorItem,
    };
    const playerSlots = slots.slice(0, 46).map((item, inventorySlot) => ({
      inventorySlot,
      windowSlot:
        openWindow && openWindow.id !== 0
          ? windowSlotForInventoryIndex(openWindow, inventorySlot)
          : inventorySlot,
      item,
    }));
    const windowPlayerSlots: Array<{
      windowSlot: number;
      inventorySlot: number;
      item: BotItemStack;
    }> = [];
    if (openWindow && openWindow.id !== 0) {
      for (const entry of listWindowItems(openWindow, "player")) {
        if (entry.inventorySlot === undefined) continue;
        windowPlayerSlots.push({
          windowSlot: entry.slot,
          inventorySlot: entry.inventorySlot,
          item: entry.item,
        });
      }
    }
    return {
      inventory: mergedInventory,
      playerSlots,
      windowPlayerSlots,
      metadata: {
        openWindowId: openWindow?.id ?? null,
        windowOpen: openWindow !== null,
        mergedFromWindow,
        stateId: openWindow?.stateId ?? null,
      },
    };
  }

  private formatClickInfo(
    params: Record<string, unknown> | null,
    fallback: {
      windowId: number;
      stateId: number | null;
      slot: number;
      mouseButton: number;
      mode: number;
      overrides?: ClickSlotOverrides;
      cursorItem: BotItemStack | null;
    },
  ): Record<string, unknown> {
    if (params) {
      const cursor = params.cursorItem ?? params.item ?? null;
      return {
        name: "window_click",
        windowId: params.windowId ?? fallback.windowId,
        stateId: params.stateId ?? fallback.stateId ?? 0,
        slot: params.slot ?? fallback.slot,
        mouseButton: params.mouseButton ?? params.button ?? fallback.mouseButton,
        mode: params.mode ?? fallback.mode,
        changedSlots: params.changedSlots ?? [],
        cursorItem: cursor,
        ...(params.action !== undefined ? { action: params.action } : {}),
        ...(params.item !== undefined ? { item: params.item } : {}),
      };
    }
    const changedSlots =
      fallback.overrides?.changedSlots !== undefined ? fallback.overrides.changedSlots : [];
    const cursor =
      fallback.overrides?.cursorItem !== undefined
        ? fallback.overrides.cursorItem
        : fallback.cursorItem;
    return {
      name: "window_click",
      windowId: fallback.windowId,
      stateId: fallback.overrides?.stateId ?? fallback.stateId ?? 0,
      slot: fallback.slot,
      mouseButton: fallback.mouseButton,
      mode: fallback.mode,
      changedSlots,
      cursorItem: cursor,
    };
  }

  private buildSnapshotView(
    entry: FormattedWindowHistoryEntry | null,
    fallbackWindow: BotWindowSnapshot | null,
  ): Record<string, unknown> {
    const window = entry?.open ? entry.window : fallbackWindow;
    return {
      open: entry ? entry.open : fallbackWindow !== null,
      windowId: window?.id ?? entry?.windowId ?? null,
      stateId: window?.stateId ?? entry?.stateId ?? null,
      title: window?.title ?? null,
      slots: window?.slots ?? [],
      cursorItem: window?.cursorItem ?? null,
      snapshotId: entry?.snapshotId ?? null,
      timestamp: entry?.timestamp ?? window?.timestamp ?? null,
      sequence: entry?.sequence ?? window?.sequence ?? null,
      window,
    };
  }

  private serializeWaitEvent(
    event: SessionPacketEvent,
    includeData: boolean,
    includeRawHex: boolean,
  ): Record<string, unknown> {
    const summary = summarizePacket(event.name, event.direction, event.data, event.version);
    return {
      ...serializePacketEvent(event, includeData, includeRawHex),
      summary: summary.summary,
      category: summary.category,
      windowId: summary.windowId,
      stateId: summary.stateId,
    };
  }

  private async readLiveState<T>(
    target: SessionPacketSource,
    read: () => T | Promise<T>,
  ): Promise<LiveStateRead<T>> {
    if (this.resolveLiveTarget() !== target) return { status: "ended" };
    try {
      return { status: "ready", value: await read() };
    } catch (error) {
      if (error instanceof BotError) {
        if (error.code === "bot_not_ready" || error.code === "session_not_ready") {
          return this.resolveLiveTarget() === target ? { status: "pending" } : { status: "ended" };
        }
        if (
          error.code === "session_not_active" ||
          error.code === "bot_not_found" ||
          error.code === "session_render_unavailable"
        ) {
          return { status: "ended" };
        }
      }
      throw error;
    }
  }

  private async entityMatchesFor(
    target: SessionPacketSource,
    filter: EntityWaitFilter,
  ): Promise<{ entities: BotEntitySnapshot[]; total: number }> {
    return target === "bot"
      ? this.bots.getEntityMatches(filter)
      : this.sessions.getEntityMatches(filter);
  }

  private async blockFor(target: SessionPacketSource, position: Point3): Promise<BotBlockAtResult> {
    return target === "bot" ? this.bots.getBlock(position) : this.sessions.getBlock(position);
  }

  private requirePacketSource(): SessionPacketSource {
    const target = this.resolveLiveTarget();
    if (!target) throw noActiveSessionError();
    return target;
  }

  private async chatStateFor(target: "bot" | "session"): Promise<BotChatState> {
    return target === "bot" ? this.bots.getChatState() : this.sessions.getChatState();
  }

  private async windowFor(target: "bot" | "session"): Promise<BotWindowSnapshot | null> {
    return target === "bot" ? this.bots.getWindow() : this.sessions.getWindow();
  }

  private async scoreboardFor(target: "bot" | "session"): Promise<BotScoreboardState> {
    return target === "bot" ? this.bots.getScoreboard() : this.sessions.getScoreboard();
  }

  private botState(): BotSessionState {
    const snapshot = this.bots.getSnapshot();
    return {
      source: "bot",
      active: isBotActiveState(snapshot.bot.state),
      ready: snapshot.bot.state === "ready",
      ...snapshot,
    };
  }

  private proxySessionState(): ActiveProxySessionState {
    return {
      source: "session",
      ...this.sessions.getSnapshot(),
      hud: this.sessions.getActiveHud()?.hud ?? null,
      render: this.renderer.getSummary(),
      controls: this.sessions.getControls(),
      navigation: this.sessions.getNavigationState(),
      nearbyEntities: this.sessions.getNearbyEntities(),
    };
  }
}

function buildPacketQueryPredicate(input: PacketQuery) {
  return buildPacketPredicate({
    ...(input.direction !== undefined ? { direction: input.direction } : {}),
    ...(input.state !== undefined ? { state: input.state } : {}),
    ...(input.name !== undefined ? { name: input.name } : {}),
    ...(input.contains !== undefined ? { contains: input.contains } : {}),
    ...(input.regex !== undefined ? { regex: input.regex } : {}),
    ...(input.caseSensitive !== undefined ? { caseSensitive: input.caseSensitive } : {}),
  });
}
