import type { EventEmitter } from "node:events";

export type BotLifecycleState = "connecting" | "spawning" | "ready" | "disconnected" | "error";

export type BotAuthMode = "offline" | "microsoft";

export type BotControlName = "forward" | "back" | "left" | "right" | "jump" | "sneak" | "sprint";

export interface Point3 {
  x: number;
  y: number;
  z: number;
}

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
  selectedItem: BotItemStack | null;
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
  scoreboard: {
    sidebar: BotScoreboard | null;
    list: BotScoreboard | null;
    belowName: BotScoreboard | null;
  };
  chat: BotChatMessage[];
  actionBar: BotActionBarState | null;
  title: BotTitleState | null;
  tabList: BotTabList;
  menu: BotWindowSnapshot | null;
  effects: BotEffectState[];
  world: BotWorldState;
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

export interface BotInfo {
  id: string;
  label: string | null;
  username: string;
  host: string;
  port: number;
  requestedVersion: string;
  version: string | null;
  auth: BotAuthMode;
  state: BotLifecycleState;
  connected: boolean;
  spawned: boolean;
  kicked: boolean;
  error: string | null;
  authPrompt: {
    userCode: string;
    verificationUri: string;
    expiresInSeconds: number;
  } | null;
  createdAt: number;
  connectedAt: number | null;
  spawnedAt: number | null;
  endedAt: number | null;
  lastActivityAt: number;
  position: Point3 | null;
  dimension: string | null;
  health: number | null;
  food: number | null;
  ping: number | null;
  warnings: string[];
}

export interface BotSnapshot {
  bot: BotInfo;
  hud: BotHudState;
  nearbyEntities: NearbyEntity[];
  controls: BotControlName[];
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

export interface BotServiceSnapshot {
  total: number;
  active: number;
  ready: number;
  bots: BotInfo[];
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
  showTabList?: boolean;
  showTitle?: boolean;
  showCrosshair?: boolean;
  showEffects?: boolean;
  showDebug?: boolean;
  debugLines?: string[];
}

export interface ScreenshotInput {
  botId?: string;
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

export interface ScreenshotResult {
  botId: string;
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
