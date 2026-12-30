import { isBotActiveState } from "@shared/contracts/bots";
import { createIdleLiveViewStatus, type LiveViewStatus } from "@shared/live/liveView";
import { toJsonSafe } from "@/main/capture/preview/jsonSafe";
import { validatePacketData } from "@/main/protocol/packetSyntax";
import type { BotService } from "./BotService";
import { blockFingerprint } from "./blocks";
import { matchesTextQuery } from "./botState";
import { BotError } from "./errors";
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
  filterChatMessages,
  filterInventorySnapshot,
  filterWindowSnapshot,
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

export type WindowInspectionInput = WindowQuery;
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
  constructor(
    private readonly bots: BotService,
    private readonly sessions: SessionRenderService,
    private readonly renderer: RenderService,
    private readonly packetMonitor: SessionPacketMonitor,
  ) {}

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
    const filtered = filterInventorySnapshot(inventory, input);
    return {
      source: target,
      username: this.targetUsername(target),
      ...filtered.inventory,
      ...(filtered.matches !== null ? { matches: filtered.matches } : {}),
    };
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
  ): Promise<{
    clicked: true;
    slot: number;
    mouseButton: number;
    mode: number;
    menu: BotWindowSnapshot | null;
  }> {
    const target = this.resolveTarget();
    if (target === "bot") return this.bots.clickSlot(slot, mouseButton, mode);
    if (target === "session") return this.sessions.clickSlot(slot, mouseButton, mode);
    throw noActiveSessionError();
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
