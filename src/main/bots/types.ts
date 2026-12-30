import type { EventEmitter } from "node:events";
import type { BotAuthMode, BotInfo, Point3 } from "@shared/contracts/bots";
import type { DialogView } from "@shared/minecraft";

export type {
  BotAuthMode,
  BotInfo,
  BotLifecycleState,
  BotServiceSnapshot,
  Point3,
} from "@shared/contracts/bots";

export type BotControlName = "forward" | "back" | "left" | "right" | "jump" | "sneak" | "sprint";

/**
 * The subset of a Mineflayer bot that Cheese touches. Keeping this structural
 * lets tests drive the full bot service with a deterministic fake bot.
 */
export type MineflayerBot = EventEmitter & Record<string, any>;

export type BotFactory = (options: Record<string, unknown>) => MineflayerBot;

export interface BotItemStack {
  slot: number;
  name: string;
  displayName: string;
  count: number;
  durabilityUsed: number | null;
  maxDurability: number | null;
  enchanted: boolean;
  customName: string | null;
  /** Flattened lore lines as plain text. */
  lore: string[];
  /** Flattened lore lines as legacy MOTD text. */
  loreMotd: string[];
  /** Simplified custom_data component / legacy custom NBT payload. */
  customData: unknown;
  /** Persistent-data-like payload from custom_data, when present. */
  pdc: unknown;
  /** Inventory slot index (9–44 for main/hotbar) when an item was mapped from a container window. */
  inventorySlot?: number;
  /** Window slot index where this item appeared, when it came from an open window snapshot. */
  windowSlot?: number | null;
}

export interface BotWindowSnapshot {
  id: number;
  type: string;
  title: string;
  titleMotd: string;
  slots: Array<BotItemStack | null>;
  containerSlots: number;
  inventoryStart: number;
  inventoryEnd: number;
  hotbarStart: number;
  /** Item currently held on the mouse cursor inside this window. */
  cursorItem: BotItemStack | null;
  /** Server window state id when known from a packet-derived snapshot. */
  stateId?: number | null;
  /** Unix epoch millisecond timestamp for packet-derived snapshots. */
  timestamp?: number;
  /** Live session packet sequence for packet-derived snapshots. */
  sequence?: number;
  /** Session source for packet-derived snapshots. */
  source?: "bot" | "session";
  /** Monotonic snapshot id inside the GUI debugger. */
  snapshotId?: number;
}

export interface BotArmorSlots {
  helmet: BotItemStack | null;
  chestplate: BotItemStack | null;
  leggings: BotItemStack | null;
  boots: BotItemStack | null;
}

export interface BotInventorySnapshot {
  id: number;
  type: string;
  title: string;
  titleMotd: string;
  selectedSlot: number;
  heldItem: BotItemStack | null;
  cursorItem: BotItemStack | null;
  offhand: BotItemStack | null;
  armor: BotArmorSlots;
  /** Every player inventory slot, indexed by protocol slot number. */
  slots: Array<BotItemStack | null>;
  /** Main inventory slots between inventoryStart and hotbarStart. */
  main: Array<BotItemStack | null>;
  /** Nine hotbar slots starting at hotbarStart. */
  hotbar: Array<BotItemStack | null>;
  inventoryStart: number;
  inventoryEnd: number;
  hotbarStart: number;
}

export interface BotRotation {
  yawRadians: number;
  pitchRadians: number;
  yawDegrees: number;
  pitchDegrees: number;
}

export interface BotPositionSnapshot {
  position: Point3 | null;
  velocity: Point3 | null;
  rotation: BotRotation | null;
  onGround: boolean | null;
  dimension: string | null;
  eyeHeight: number | null;
  eyePosition: Point3 | null;
  blockPosition: { x: number; y: number; z: number } | null;
  chunk: { x: number; z: number } | null;
  /** Cardinal/intercardinal direction the player is facing. */
  facing: string | null;
}

export interface BotScoreboardItem {
  name: string;
  displayName: string;
  displayMotd: string;
  value: number;
}

export interface BotScoreboard {
  name: string;
  title: string;
  titleMotd: string;
  items: BotScoreboardItem[];
}

export interface BotScoreboardState {
  sidebar: BotScoreboard | null;
  list: BotScoreboard | null;
  belowName: BotScoreboard | null;
}

export interface BotBossBar {
  entityUUID: string;
  title: string;
  titleMotd: string;
  health: number;
  color: string;
  dividers: number;
  flags: number;
  dragon: boolean;
  darkenSky: boolean;
  createFog: boolean;
}

export interface BotChatMessage {
  id: number;
  timestamp: number;
  channel: "chat" | "system" | "game_info";
  sender: string | null;
  text: string;
  motd: string;
  verified: boolean | null;
}

export interface BotActionBarState {
  text: string;
  motd: string;
  updatedAt: number;
}

export interface BotTitleState {
  title: string | null;
  subtitle: string | null;
  updatedAt: number;
  fadeInTicks: number;
  stayTicks: number;
  fadeOutTicks: number;
}

export interface BotTabListPlayer {
  name: string;
  /** Formatted display name (component text), when the server sent one. */
  displayName?: string;
  /** Formatted display name as legacy MOTD text. */
  displayNameMotd?: string;
  ping: number | null;
  gamemode: string | null;
}

export interface BotTabList {
  header: string;
  headerMotd: string;
  footer: string;
  footerMotd: string;
  players: BotTabListPlayer[];
}

export interface BotEffectState {
  id: number;
  name: string;
  amplifier: number;
  durationTicks: number;
  durationSeconds: number;
}

export interface BotExperienceState {
  level: number;
  progress: number;
  points: number;
}

export interface BotWorldState {
  version: string | null;
  dimension: string | null;
  gameMode: string | null;
  difficulty: string | null;
  hardcore: boolean;
  minY: number | null;
  height: number | null;
  timeOfDay: number | null;
  day: number | null;
  isRaining: boolean;
  thunderState: number | null;
}

export interface BotHudState {
  capturedAt: number;
  health: number;
  maxHealth: number;
  absorption: number;
  food: number;
  foodSaturation: number;
  oxygenLevel: number;
  maxOxygenLevel: number;
  armor: number;
  experience: BotExperienceState;
  selectedSlot: number;
  hotbar: Array<BotItemStack | null>;
  offhand: BotItemStack | null;
  heldItem: BotItemStack | null;
  crosshair: boolean;
  bossBars: BotBossBar[];
  scoreboard: BotScoreboardState;
  chat: BotChatMessage[];
  actionBar: BotActionBarState | null;
  title: BotTitleState | null;
  tabList: BotTabList;
  menu: BotWindowSnapshot | null;
  /** Active 1.21.6+ dialog, when the server opened one with inline data. */
  dialog: DialogView | null;
  effects: BotEffectState[];
  world: BotWorldState;
}

export interface BotChatState {
  messages: BotChatMessage[];
  actionBar: BotActionBarState | null;
  title: BotTitleState | null;
}

export interface NearbyEntity {
  id: number;
  name: string;
  displayName: string;
  type: string;
  category: string;
  username: string | null;
  nameTag: string | null;
  invisible: boolean;
  distance: number;
  position: Point3;
}

export interface EntityQuery {
  maxDistance?: number;
  limit?: number;
  category?: string;
  name?: string;
  username?: string;
}

export type BlockFace = "top" | "bottom" | "north" | "south" | "east" | "west";
export type ItemHand = "main" | "offhand";
export type ItemUseAction = "use" | "release";

export interface BotBlockSnapshot {
  name: string;
  displayName: string;
  type: number;
  stateId: number;
  hardness: number | null;
  diggable: boolean;
  solid: boolean;
  transparent: boolean;
  liquid: boolean;
  boundingBox: string | null;
  properties: Record<string, string>;
  position: { x: number; y: number; z: number };
  distance: number | null;
}

export interface BotBlockAtResult {
  loaded: boolean;
  block: BotBlockSnapshot | null;
}

export interface FindBlocksQuery {
  name?: string;
  maxDistance: number;
  limit: number;
}

export interface BotEntityEquipment {
  heldItem: BotItemStack | null;
  offhand: BotItemStack | null;
  helmet: BotItemStack | null;
  chestplate: BotItemStack | null;
  leggings: BotItemStack | null;
  boots: BotItemStack | null;
}

export interface BotEntitySnapshot extends NearbyEntity {
  uuid: string | null;
  velocity: Point3 | null;
  rotation: BotRotation | null;
  height: number | null;
  width: number | null;
  eyeHeight: number | null;
  onGround: boolean | null;
  health: number | null;
  equipment: BotEntityEquipment;
  metadata: unknown;
}

export interface EntityWaitFilter {
  entityId?: number;
  username?: string;
  name?: string;
  category?: string;
  maxDistance: number;
}

export interface ChatQuery {
  limit: number;
  afterId?: number;
  channel?: BotChatMessage["channel"];
  sender?: string;
  contains?: string;
  regex?: string;
  caseSensitive: boolean;
}

export interface WindowQuery {
  includeEmpty: boolean;
  item?: string;
}

export interface InventoryQuery {
  includeEmpty: boolean;
  item?: string;
}

export type BotNavigationStatus =
  "idle" | "walking" | "following" | "arrived" | "stopped" | "error";

export type BotNavigationPathStatus = "success" | "partial" | "noPath" | "timeout";

export type BotNavigationGoal =
  | {
      kind: "near";
      x: number;
      y: number;
      z: number;
      range: number;
    }
  | {
      kind: "follow";
      username: string | null;
      entityId: number;
      range: number;
    };

export interface BotNavigationSnapshot {
  status: BotNavigationStatus;
  goal: BotNavigationGoal | null;
  startedAt: number | null;
  updatedAt: number | null;
  pathStatus: BotNavigationPathStatus | null;
  pathLength: number | null;
  /** Direct distance in blocks from the bot to the goal target, when known. */
  distance: number | null;
  error: string | null;
}

export interface BotWalkInput {
  x: number;
  y: number;
  z: number;
  range: number;
  sprint: boolean;
  parkour: boolean;
  allowDig: boolean;
  wait: boolean;
  timeoutMs: number;
}

export interface BotWalkResult {
  arrived: boolean;
  timedOut: boolean;
  stopped: boolean;
  navigation: BotNavigationSnapshot;
}

export interface BotFollowInput {
  username?: string;
  entityId?: number;
  range: number;
  sprint: boolean;
  parkour: boolean;
  allowDig: boolean;
}

export interface BotFollowResult {
  target: {
    username: string | null;
    entityId: number;
  };
  navigation: BotNavigationSnapshot;
}

export interface BotStopResult {
  stopped: boolean;
  navigation: BotNavigationSnapshot;
}

export interface BotSnapshot {
  bot: BotInfo;
  hud: BotHudState;
  nearbyEntities: NearbyEntity[];
  controls: BotControlName[];
  navigation: BotNavigationSnapshot;
  render: BotRenderSummary;
}

export interface BotRenderSummary {
  engine: "raster";
  assetsReady: boolean;
  assetsPath: string;
  assetsSource: string;
  entitiesIncluded: boolean;
  warnings: string[];
}

export interface LaunchBotInput {
  host: string;
  port: number;
  username?: string;
  accountId?: string;
  auth?: BotAuthMode;
  version?: string;
  label?: string;
  viewDistance?: number;
}

export interface LookAtTarget {
  x: number;
  y: number;
  z: number;
}

export interface BotLookInput {
  yawDegrees?: number;
  pitchDegrees?: number;
  lookAt?: LookAtTarget;
  force?: boolean;
}

export type RenderFormat = "png" | "jpeg";

export type NametagMode = "vanilla" | "all" | "off";

export interface EntityRenderInfo {
  included: boolean;
  reason: string | null;
  rendered: number;
  nametags: number;
  displayEntities: number;
  physicsEntities: number;
  proxies: number;
  textDisplays: number;
}

export interface HudRenderOptions {
  showChat?: boolean;
  showScoreboard?: boolean;
  showBossBars?: boolean;
  showActionBar?: boolean;
  showHotbar?: boolean;
  showMenu?: boolean;
  showDialog?: boolean;
  showTabList?: boolean;
  showTitle?: boolean;
  showCrosshair?: boolean;
  showEffects?: boolean;
  showDebug?: boolean;
  debugLines?: string[];
}

export interface ScreenshotInput {
  width: number;
  height: number;
  viewDistance?: number;
  yawRadians?: number;
  pitchRadians?: number;
  fov?: number;
  includeHud: boolean;
  hud?: HudRenderOptions;
  nametags?: NametagMode;
  format: RenderFormat;
  quality?: number;
  save: boolean;
  directory?: string;
}

/** One live-viewer frame: always JPEG, never written to disk. */
export type LiveFrameInput = Pick<
  ScreenshotInput,
  "width" | "height" | "viewDistance" | "fov" | "includeHud" | "hud" | "nametags" | "quality"
>;

export interface ScreenshotResult {
  source: "bot" | "session";
  username: string;
  image: Buffer;
  mimeType: "image/png" | "image/jpeg";
  format: RenderFormat;
  width: number;
  height: number;
  bytes: number;
  capturedAt: number;
  viewDistance: number;
  position: Point3 | null;
  rotation: { yawDegrees: number; pitchDegrees: number };
  hud: {
    enabled: boolean;
    surfaces: string[];
  };
  entities: EntityRenderInfo;
  savedTo: string | null;
  warnings: string[];
}

export interface PanoramaInput extends Omit<ScreenshotInput, "yawRadians"> {
  startYawRadians?: number;
  faces?: number;
}

export interface PanoramaResult extends Omit<ScreenshotResult, "width" | "height"> {
  width: number;
  height: number;
  faceWidth: number;
  faceHeight: number;
  faces: number;
}

export interface RenderAssetsStatus {
  path: string;
  source: "configured" | "environment" | "data" | "working-directory";
  ready: boolean;
  entityModelsPath: string;
  entityDefinitionsPath: string;
  hint: string;
}

export interface RenderInfo {
  engine: {
    id: "raster";
    library: "mineflayer-headless-render";
    description: string;
    packetDerived: boolean;
    requiresMinecraftClient: boolean;
    requiresNativeCanvas: boolean;
    capabilities: string[];
    limitations: string[];
  };
  hud: {
    library: "cheese-pixel-hud";
    features: string[];
  };
  entities: {
    customRenderers: string[];
    nametags: true;
    displayEntities: string[];
    physicsEntities: string[];
    proxyFallback: string;
  };
  assets: RenderAssetsStatus;
  supportedBotVersions: string[];
  defaultBotVersion: string;
  rendererAssetVersion: string;
}

export interface InstallAssetsResult {
  installed: boolean;
  alreadyPresent: boolean;
  path: string;
  filesChecked: string[];
  message: string;
}
