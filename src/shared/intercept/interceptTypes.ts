import type { PacketDirection, ProtocolState } from "@shared/contracts/models";

/** Hard limits shared by validation, persistence, the broker, and the UI. */
export const MAX_INTERCEPT_RULES = 32;
export const MAX_INTERCEPT_NAME_LENGTH = 64;
export const MAX_INTERCEPT_DESCRIPTION_LENGTH = 240;
export const MAX_INTERCEPT_PATTERNS = 32;
export const MAX_INTERCEPT_PATTERN_LENGTH = 128;
export const MAX_INTERCEPT_JSON_LENGTH = 16 * 1024 * 1024;
export const MAX_INTERCEPT_QUEUE = 2_000;

export const DEFAULT_INTERCEPT_RULE_ID = "rule-all";

export const INTERCEPT_DIRECTIONS = ["both", "incoming", "outgoing"] as const;
export type InterceptDirectionFilter = (typeof INTERCEPT_DIRECTIONS)[number];

export const INTERCEPT_STATES = [
  "any",
  "handshaking",
  "status",
  "login",
  "configuration",
  "play",
] as const;
export type InterceptStateFilter = (typeof INTERCEPT_STATES)[number];

/** User-editable shape of one pause rule. */
export interface InterceptRuleInput {
  name: string;
  description: string;
  enabled: boolean;
  direction: InterceptDirectionFilter;
  state: InterceptStateFilter;
  /** Case-insensitive packet-name globs; `*` matches any run, `?` one character. */
  patterns: string[];
}

export interface InterceptRule extends InterceptRuleInput {
  id: string;
  createdAt: number;
  updatedAt: number;
}

/** Persisted intercept settings. Interception is off until the user turns it on. */
export interface InterceptConfig {
  enabled: boolean;
  rules: InterceptRule[];
}

export type InterceptQueueStatus = "paused" | "queued";

/** Lightweight metadata for one held packet, safe to broadcast in snapshots. */
export interface InterceptQueueItem {
  id: string;
  status: InterceptQueueStatus;
  version: string;
  state: ProtocolState;
  direction: PacketDirection;
  packetId: number;
  name: string;
  length: number;
  timestamp: number;
}

/** Complete paused-packet detail, fetched only for the head of the queue. */
export interface InterceptPausedPacket extends InterceptQueueItem {
  /** Pretty-printed JSON with lossless `$cheese` tags for BigInt and bytes. */
  json: string;
  rawHex: string;
}

/** Runtime snapshot broadcast after queue or configuration changes. */
export interface InterceptSnapshot {
  config: InterceptConfig;
  /** FIFO queue; the head is `paused` while the rest are `queued`. */
  queue: InterceptQueueItem[];
  /** Id of the packet currently being edited, or null when the queue is empty. */
  pausedId: string | null;
}

export function createDefaultInterceptRule(now = 0): InterceptRule {
  return {
    id: DEFAULT_INTERCEPT_RULE_ID,
    name: "All packets",
    description: "Pause every proxied or bot packet.",
    enabled: true,
    direction: "both",
    state: "any",
    patterns: ["*"],
    createdAt: now,
    updatedAt: now,
  };
}

export function createDefaultInterceptConfig(): InterceptConfig {
  return {
    enabled: false,
    rules: [createDefaultInterceptRule()],
  };
}

export function createEmptyInterceptSnapshot(): InterceptSnapshot {
  return {
    config: createDefaultInterceptConfig(),
    queue: [],
    pausedId: null,
  };
}
