import {
  createDefaultLogSettings,
  type LogSettings,
  type LogStatus,
} from "@shared/settings/logging";
import { DEFAULT_MCP_SETTINGS, type McpSettings, type McpStatus } from "@shared/settings/mcp";
import { createDefaultUiPreferences, type UiPreferences } from "@shared/settings/uiPreferences";

export type AccountMode = "offline" | "microsoft";

export interface Account {
  id: string;
  mode: AccountMode;
  username: string;
  uuid: string;
  /** Opaque key for the Microsoft token cache. Never contains token data. */
  authKey?: string;
  createdAt: number;
}

export interface ConnectionSettings {
  targetHost: string;
  targetPort: number;
  version: string;
  listenHost: string;
  listenPort: number;
  spoofHost: string;
  spoofUuid: string;
  /** Optional Forge FML handshake marker token (for example FML3 or FORGE). */
  forgeFml: string;
  selectedAccountId: string | null;
}

export type FieldErrors = Partial<Record<keyof ConnectionSettings, string>>;

/** How Cheese handles server-initiated transfer redirects (1.20.5+). */
export type TransferRedirectPolicy = "ask" | "allow" | "deny";

/** Whether Cheese re-signs secure chat/commands with the selected account. */
export type ChatSigningPolicy = "auto" | "off";

export interface AppPreferences {
  transferRedirects: TransferRedirectPolicy;
  chatSigning: ChatSigningPolicy;
  /** Packet log sink settings; file saving is disabled by default. */
  logging: LogSettings;
  /** Interface scale and Monitor split width persisted with app preferences. */
  ui: UiPreferences;
  /** Embedded local MCP server; disabled by default. */
  mcp: McpSettings;
}

export const DEFAULT_APP_PREFERENCES: AppPreferences = {
  transferRedirects: "ask",
  chatSigning: "auto",
  logging: createDefaultLogSettings(),
  ui: createDefaultUiPreferences(),
  mcp: { ...DEFAULT_MCP_SETTINGS },
};

/** User's answer to a transfer redirect prompt. */
export type TransferDecision = "allow" | "always_allow" | "deny";

/** One pending server transfer request shown in the renderer prompt. */
export interface TransferRequest {
  id: string;
  version: string;
  state: "configuration" | "play";
  /** Destination host and port requested by the upstream server. */
  host: string;
  port: number;
  /** Current proxy target server that asked for the transfer. */
  fromHost: string;
  fromPort: number;
  timestamp: number;
}

export type PacketDirection = "incoming" | "outgoing";

export type ProtocolState = "handshaking" | "status" | "login" | "configuration" | "play";

/**
 * How much of a newly captured packet is retained for one state + direction.
 * - `full`: keep summary, raw payload bytes, and decoded fields (default).
 * - `metadata`: keep only the summary (name, size, provenance, ...); drop raw
 *   bytes and decoded fields when the packet arrives.
 * - `off`: skip capture entirely before the packet enters the store.
 */
export type CaptureDetailLevel = "full" | "metadata" | "off";

/** Per-state and per-direction capture detail levels. */
export type CaptureDetailLevels = Record<
  ProtocolState,
  Record<PacketDirection, CaptureDetailLevel>
>;

export type PacketCodecSource = "builtin" | "custom";

export type PacketValidity = "valid" | "invalid";

export type PacketValidationReason =
  | "valid"
  | "unknown_packet_id"
  | "decode_error"
  | "trailing_bytes"
  | "round_trip_mismatch"
  | "encode_error";

/** Result of decoding and/or lazily re-encoding a captured packet. */
export interface PacketValidation {
  validity: PacketValidity;
  reason: PacketValidationReason;
  diagnostic?: string;
  rawBytes: number;
  encodedBytes?: number;
  /** First differing byte offset inside the raw payload (round-trip mismatch). */
  firstDifference?: number;
}

/** Where a captured packet came from: relayed unchanged, or produced by Cheese. */
export type PacketProvenanceKind = "relayed" | "proxy_generated" | "proxy_rewritten";

/** Why Cheese generated or rewrote a packet. Each reason maps to one capture site. */
export type PacketProvenanceReason =
  | "handshake"
  | "login_start"
  | "login_acknowledged"
  | "spoofed_uuid"
  | "chat_session"
  | "chat_signing"
  | "chat_acknowledgement"
  | "transfer_redirect"
  | "script_sent"
  | "script_rewritten"
  | "intercept_rewritten"
  | "session_control"
  | "client_injection"
  | "raw_injection";

/**
 * Origin provenance for one captured packet. Direction identifies the leg the
 * packet travelled on; `kind` and `reason` identify whether Cheese produced it.
 */
export type PacketProvenance =
  | { kind: "relayed" }
  | { kind: "proxy_generated"; reason: PacketProvenanceReason }
  | { kind: "proxy_rewritten"; reason: PacketProvenanceReason };

/** Compact summary of the payload codec that matched a custom payload packet. */
export interface PacketCodecSummary {
  id: string;
  label: string;
  source: PacketCodecSource;
  status: "ok" | "error";
  error?: string;
}

/** One entity spawned by a play-state packet. */
export interface PacketEntitySpawn {
  /** Entity key scoped to the active session: `e:<numeric entity id>`. */
  key: string;
  /** Canonical entity type identifier (for example `zombie` or `experience_orb`). */
  type: string;
  /** Lowercase player UUID when the spawned entity belongs to a player. */
  uuid?: string;
}

/** Player profile skin details received from a player-info or 1.7 spawn packet. */
export interface PacketPlayerSkin {
  /** Lowercase player UUID. */
  uuid: string;
  /** Player profile name when present in the packet. */
  name?: string;
  /** HTTPS skin texture URL from the profile's `textures` property. */
  skinUrl?: string;
  /** HTTPS cape texture URL from the profile's `textures` property. */
  capeUrl?: string;
  /** True when the skin uses the slim (Alex) model. */
  slim?: boolean;
  /** Game mode reported by legacy player-info add-player entries. */
  gamemode?: string;
  /** Latency reported by player-info entries, when present. */
  ping?: number;
}

/** Entity spawn/removal facts extracted from one captured packet. */
export interface PacketEntityInfo {
  spawns?: PacketEntitySpawn[];
  /** Entity keys removed by this packet. */
  removals?: string[];
  /** Resets live entity tracking for the session (respawn / dimension change). */
  reset?: boolean;
  /** Player profile/skin updates carried by this packet. */
  playerSkins?: PacketPlayerSkin[];
}

export interface PacketSummary {
  id: number;
  direction: PacketDirection;
  state: ProtocolState;
  version: string;
  packetId: number;
  name: string;
  /** Custom payload channel identifier, also appended to `name` after `|`. */
  channel?: string;
  /** Codec that decoded this payload, when one matched. */
  codec?: PacketCodecSummary;
  /** True wire origin: relayed unchanged, or generated/rewritten by Cheese. */
  provenance: PacketProvenance;
  /** Entity spawn/removal events derived from decoded play-state packets. */
  entities?: PacketEntityInfo;
  /**
   * Set to "invalid" when the base packet decoder failed (unknown packet id,
   * malformed body, or trailing bytes). Normally decoded packets omit this.
   */
  validity?: PacketValidity;
  /** Decode diagnostic carried with invalid packets. */
  diagnostic?: string;
  /** Uncompressed packet payload size, including the packet ID. */
  length: number;
  timestamp: number;
  /**
   * True when a capture detail level dropped the payload on arrival. The
   * summary stays usable (list, Stats, metadata search) but raw bytes/decoded
   * fields, content search, detail viewers, saves, and resends are unavailable.
   */
  metadataOnly?: boolean;
}

export interface PacketPreview {
  hexDump: string;
  /** Raw preview bytes as lowercase hex, capped to the same limit as hexDump. */
  rawHex: string;
  json: string;
  strings: string;
  hexTruncated: boolean;
  jsonTruncated: boolean;
  stringsTruncated: boolean;
}

/**
 * Lazy compact preview of one stored packet's decoded fields for the Monitor
 * row list. `dataPreview` is empty when the packet has no displayable fields.
 */
export interface PacketRowPreview {
  id: number;
  dataPreview: string;
}

export interface PacketDetail extends PacketSummary {
  preview: PacketPreview;
  /** Lazy decode/round-trip validity result, computed when detail is requested. */
  validation?: PacketValidation;
}

/* ------------------------------------------------------------------ */
/* Search and filters                                                   */
/* ------------------------------------------------------------------ */

export type ContentView = "strings" | "json" | "hex";

/** Half-open byte range `[start, end)` in the raw packet payload (packet id + body). */
export interface ByteRange {
  start: number;
  end: number;
}

/** Object key or array index in the sanitised decoded packet data. */
export type JsonPathSegment = string | number;

/**
 * Byte range of one decoded field (or array element) inside the raw payload.
 * `path` follows the sanitised JSON tree from the decoded `params` root; the
 * segment is `[]` for the whole decoded object. Byte offsets include the packet
 * id prefix and may cover nested fields, length prefixes and opaque types.
 */
export interface FieldSpan extends ByteRange {
  path: JsonPathSegment[];
}

/**
 * Lazy field-to-byte map for one captured packet. `header` is the packet id
 * varint at the start of the payload; `spans` is sorted by start offset.
 * `truncated` is true when very large arrays or the span cap collapsed some
 * per-element detail (the enclosing field span still covers the bytes).
 */
export interface PacketFieldMap {
  header: ByteRange | null;
  spans: FieldSpan[];
  truncated: boolean;
}

/** A text match inside one key or value of the sanitised JSON tree. */
export interface JsonMatch {
  /** Object keys and array indices from the root of the sanitised value. */
  path: JsonPathSegment[];
  part: "key" | "value";
  /** UTF-16 offsets into the key text or the value's display text (unquoted). */
  start: number;
  end: number;
}

/** Per-packet content-search summary used for list filtering and row badges. */
export interface PacketSearchResult {
  id: number;
  /** Content views with at least one match (empty when only metadata matched). */
  views: ContentView[];
  counts: Record<ContentView, number>;
}

export interface SearchPacketsData {
  query: string;
  matches: PacketSearchResult[];
}

/** Match locations for one packet, used for highlighting and match navigation. */
export interface PacketContentMatches {
  id: number;
  query: string;
  hex: ByteRange[];
  strings: ByteRange[];
  json: JsonMatch[];
  counts: Record<ContentView, number>;
  /** True when a view's match list hit its cap; counts stop at the same cap. */
  truncated: boolean;
}

export const FILTER_COLORS = [
  "cheese",
  "mint",
  "coral",
  "sky",
  "amber",
  "lime",
  "teal",
  "rose",
] as const;

export type FilterColor = (typeof FILTER_COLORS)[number];

export type FilterAlertMode = "off" | "toast" | "desktop";

export type FilterCaptureMode = "keep" | "ignore";

/**
 * What a filter rule does. Rules are observational: they highlight, alert, or
 * keep matching packets out of the capture buffer, and never change forwarded
 * traffic. Future interception actions can extend this object without touching
 * the query language or the rule identity.
 */
export interface FilterActions {
  /** Tint matching rows in Monitor with the rule color. */
  highlight: boolean;
  alert: FilterAlertMode;
  capture: FilterCaptureMode;
}

export interface FilterRuleInput {
  name: string;
  description: string;
  query: string;
  color: FilterColor;
  enabled: boolean;
  actions: FilterActions;
}

export interface FilterRule extends FilterRuleInput {
  id: string;
  createdAt: number;
  updatedAt: number;
}

/**
 * One packet type hidden from the Monitor list for a Minecraft version.
 * Hiding is view-only: matching packets stay in the capture, Stats, saves,
 * and resends. `name` is primary (base names also match every custom-payload
 * channel); `packetId` is the version-specific fallback when names change.
 */
export interface HiddenPacketType {
  name: string;
  state: ProtocolState;
  direction: PacketDirection;
  packetId?: number;
}

/** View-only hidden packet type lists, keyed by Minecraft version label. */
export type HiddenPacketTypes = Record<string, HiddenPacketType[]>;

/** User-editable name/description fields for a named filter profile. */
export interface FilterProfileInput {
  name: string;
  description: string;
}

/**
 * Named snapshot of filter configuration: rules, view-only hidden packet types,
 * and per-state/direction capture detail levels. The active profile tracks live
 * edits until another profile is applied or the active profile is deleted.
 */
export interface FilterProfile extends FilterProfileInput {
  id: string;
  filters: FilterRule[];
  hiddenPacketTypes: HiddenPacketTypes;
  detailLevels: CaptureDetailLevels;
  createdAt: number;
  updatedAt: number;
}

/** Snapshot of the live filter configuration plus named profiles. */
export interface FilterConfigSnapshot {
  filters: FilterRule[];
  hiddenPacketTypes: HiddenPacketTypes;
  detailLevels: CaptureDetailLevels;
  profiles: FilterProfile[];
  activeProfileId: string | null;
}

/** Full filter file contents exposed by hot reload. */
export interface FilterFileSnapshot extends FilterConfigSnapshot {
  recentSearches: string[];
}

/** Catalog entry for one packet type in a version's protocol data. */
export interface PacketTypeInfo {
  name: string;
  packetId: number;
  state: ProtocolState;
  direction: PacketDirection;
}

/** Built-in hidden packet presets; `"all"` hides the whole version catalog. */
export type HiddenPresetId = "defaults" | "movement" | "only-movement" | "all";

export interface FilterMatchResult {
  id: string;
  /** Ids of captured packets matching this rule, ascending. */
  packetIds: number[];
  /** Total content matches across matching packets (0 for metadata-only rules). */
  contentMatches: number;
}

export interface FilterEvaluation {
  results: FilterMatchResult[];
  /** Packets dropped by enabled capture-exclusion rules. */
  ignoredPackets: number;
  ignoredBytes: number;
  /** Packets dropped by a state/direction detail level set to `off`. */
  skippedPackets: number;
  skippedBytes: number;
}

/** Aggregated alert emitted by main when new captured packets match an alert rule. */
export interface FilterAlertHit {
  filterId: string;
  name: string;
  color: FilterColor;
  alert: FilterAlertMode;
  count: number;
  /** Up to three example packet names. */
  samples: string[];
  /** Newest matched packet, when it was captured. */
  latestPacketId: number | null;
  timestamp: number;
}

export interface ProxyEndpoint {
  host: string;
  port: number;
}

export interface ProxyState {
  status: "stopped" | "listening";
  listen?: ProxyEndpoint;
  target?: ProxyEndpoint;
  version?: string;
  account?: {
    id: string;
    username: string;
    mode: AccountMode;
  };
  sessionActive: boolean;
  startedAt?: number;
}

export interface AppError {
  code: string;
  title: string;
  message: string;
  hint?: string;
  context?: string;
}

export type ActionResult<T> = { ok: true; data: T } | { ok: false; error: AppError };

export interface VersionCatalog {
  versions: string[];
  defaultVersion: string;
}

export interface Bootstrap {
  catalog: VersionCatalog;
  accounts: Account[];
  settings: ConnectionSettings;
  preferences: AppPreferences;
  logStatus: LogStatus;
  mcpStatus: McpStatus;
  mcpUsage: import("@shared/mcp/usage").McpUsageSnapshot;
  bots: import("@shared/contracts/bots").BotServiceSnapshot;
  proxy: ProxyState;
  packets: PacketSummary[];
  captureGeneration: number;
  wikiUrl: string;
  filters: FilterRule[];
  recentSearches: string[];
  hiddenPacketTypes: HiddenPacketTypes;
  detailLevels: CaptureDetailLevels;
  profiles: FilterProfile[];
  activeProfileId: string | null;
  codecs: import("@shared/codecs").CodecCatalogEntry[];
  scripts: import("@shared/scripts").ScriptsSnapshot;
  intercept: import("@shared/intercept").InterceptSnapshot;
}

export interface MicrosoftDeviceCode {
  flowId: string;
  userCode: string;
  verificationUri: string;
  expiresInSeconds: number;
}

export interface MicrosoftProfileSummary {
  flowId: string;
  username: string;
  uuid: string;
}

export interface DeviceCodeState {
  userCode: string;
  verificationUri: string;
  expiresInSeconds: number;
}

export type WindowControlAction = "query" | "minimize" | "toggleMaximize" | "close";

export type WikiMatchKind = "exact" | "approximate" | "state";

/** Packet-aware, version-aware target on the Minecraft Wiki protocol page. */
export interface PacketWikiTarget {
  /** Captured packet version and protocol number. */
  version: string;
  protocol: number;
  state: ProtocolState;
  direction: PacketDirection;
  /** Wiki direction label for this packet's wire bound. */
  bound: "clientbound" | "serverbound";
  /** Base packet name with any `|channel` suffix stripped. */
  packetName: string;
  /** Section anchor (without `#`); null only when the page has no fallback. */
  anchor: string | null;
  /** Display title of the matched section, or the fallback state section. */
  heading: string | null;
  /** Full wiki URL including `#anchor`. */
  url: string;
  /** Wiki page base URL without a fragment (includes `?oldid=` for archived revisions). */
  pageUrl: string;
  pageTitle: string;
  /** Minecraft version and protocol documented by the wiki page snapshot. */
  pageVersion: string;
  pageProtocol: number;
  /** Archived wiki revision id when the target points at a version-specific oldid. */
  pageRevision?: number;
  /** ISO timestamp of the archived wiki revision. */
  pageTimestamp?: string;
  /** True when the target points at an archived revision instead of the live page. */
  archived?: boolean;
  pageMatchesVersion: boolean;
  newerThanWiki: boolean;
  match: WikiMatchKind;
  /** Version/approximation/fallback explanation; empty when exact and in-version. */
  note: string;
  /** Development-version protocol page when the packet is newer than the wiki page. */
  developmentUrl?: string;
}

export const DEFAULT_WIKI_URL = "https://minecraft.wiki/w/Java_Edition_protocol/Packets";
export const DEFAULT_WIKI_DEVELOPMENT_URL =
  "https://minecraft.wiki/w/Java_Edition_protocol/Development_version";
