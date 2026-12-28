import { isRecord } from "@shared/validation/guards";

export const BOT_ACTIVITY_LIMIT = 50;

export interface Point3 {
  x: number;
  y: number;
  z: number;
}

export type BotLifecycleState = "connecting" | "spawning" | "ready" | "disconnected" | "error";

export type BotAuthMode = "offline" | "microsoft";

export type BotActivityKind = "launch" | "state" | "action" | "render" | "disconnect" | "error";

export type BotActivityStatus = "ok" | "error";

export interface BotActivityEntry {
  id: number;
  botId: string;
  username: string;
  kind: BotActivityKind;
  message: string;
  timestamp: number;
  status: BotActivityStatus;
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

export interface BotServiceSnapshot {
  total: number;
  active: number;
  ready: number;
  bots: BotInfo[];
  /** Newest first, bounded to BOT_ACTIVITY_LIMIT. */
  recentActivity: BotActivityEntry[];
}

export function isBotActiveState(state: BotLifecycleState): boolean {
  return state === "connecting" || state === "spawning" || state === "ready";
}

export function createEmptyBotServiceSnapshot(): BotServiceSnapshot {
  return { total: 0, active: 0, ready: 0, bots: [], recentActivity: [] };
}

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function nonNegativeInt(value: unknown, fallback = 0): number {
  const number = finiteNumber(value);
  return number !== null && number >= 0 ? Math.trunc(number) : fallback;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

function sanitizePoint(value: unknown): Point3 | null {
  if (!isRecord(value)) return null;
  const x = finiteNumber(value.x);
  const y = finiteNumber(value.y);
  const z = finiteNumber(value.z);
  if (x === null || y === null || z === null) return null;
  return { x, y, z };
}

function sanitizeBotInfo(value: unknown): BotInfo | null {
  if (!isRecord(value)) return null;
  const id = typeof value.id === "string" && value.id.trim() ? value.id.trim() : null;
  const username =
    typeof value.username === "string" && value.username.trim() ? value.username.trim() : null;
  if (!id || !username) return null;
  const state: BotLifecycleState =
    value.state === "connecting" ||
    value.state === "spawning" ||
    value.state === "ready" ||
    value.state === "disconnected" ||
    value.state === "error"
      ? value.state
      : "disconnected";
  const port = nonNegativeInt(value.port, 25565);
  const authPrompt = isRecord(value.authPrompt)
    ? {
        userCode: typeof value.authPrompt.userCode === "string" ? value.authPrompt.userCode : "",
        verificationUri:
          typeof value.authPrompt.verificationUri === "string"
            ? value.authPrompt.verificationUri
            : "",
        expiresInSeconds: nonNegativeInt(value.authPrompt.expiresInSeconds),
      }
    : null;
  const warnings = Array.isArray(value.warnings)
    ? value.warnings
        .filter((warning): warning is string => typeof warning === "string")
        .slice(0, 12)
    : [];
  return {
    id: id.slice(0, 80),
    label: stringOrNull(value.label),
    username: username.slice(0, 80),
    host: typeof value.host === "string" ? value.host.slice(0, 255) : "",
    port: port >= 1 && port <= 65535 ? port : 25565,
    requestedVersion:
      typeof value.requestedVersion === "string" && value.requestedVersion
        ? value.requestedVersion
        : "1.21.4",
    version: stringOrNull(value.version),
    auth: value.auth === "microsoft" ? "microsoft" : "offline",
    state,
    connected: value.connected === true,
    spawned: value.spawned === true,
    kicked: value.kicked === true,
    error: stringOrNull(value.error),
    authPrompt,
    createdAt: nonNegativeInt(value.createdAt),
    connectedAt: finiteNumber(value.connectedAt),
    spawnedAt: finiteNumber(value.spawnedAt),
    endedAt: finiteNumber(value.endedAt),
    lastActivityAt: nonNegativeInt(value.lastActivityAt),
    position: sanitizePoint(value.position),
    dimension: stringOrNull(value.dimension),
    health: finiteNumber(value.health),
    food: finiteNumber(value.food),
    ping: finiteNumber(value.ping),
    warnings,
  };
}

function sanitizeActivity(value: unknown): BotActivityEntry | null {
  if (!isRecord(value)) return null;
  const message = typeof value.message === "string" && value.message.trim() ? value.message : null;
  if (!message) return null;
  const kind: BotActivityKind =
    value.kind === "launch" ||
    value.kind === "state" ||
    value.kind === "action" ||
    value.kind === "render" ||
    value.kind === "disconnect" ||
    value.kind === "error"
      ? value.kind
      : "action";
  return {
    id: nonNegativeInt(value.id),
    botId: typeof value.botId === "string" ? value.botId.slice(0, 80) : "",
    username: typeof value.username === "string" ? value.username.slice(0, 80) : "",
    kind,
    message: message.slice(0, 300),
    timestamp: nonNegativeInt(value.timestamp),
    status: value.status === "error" ? "error" : "ok",
  };
}

/** Sanitize a live bot snapshot received from main. */
export function sanitizeBotServiceSnapshot(value: unknown): BotServiceSnapshot {
  if (!isRecord(value)) return createEmptyBotServiceSnapshot();
  const bots = Array.isArray(value.bots)
    ? value.bots.map(sanitizeBotInfo).filter((bot): bot is BotInfo => bot !== null)
    : [];
  const recentActivity = Array.isArray(value.recentActivity)
    ? value.recentActivity
        .slice(0, BOT_ACTIVITY_LIMIT)
        .map(sanitizeActivity)
        .filter((entry): entry is BotActivityEntry => entry !== null)
    : [];
  return {
    total: bots.length,
    active: bots.filter((bot) => isBotActiveState(bot.state)).length,
    ready: bots.filter((bot) => bot.state === "ready").length,
    bots,
    recentActivity,
  };
}
