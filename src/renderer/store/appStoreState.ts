import { createEmptyBotServiceSnapshot, sanitizeBotServiceSnapshot } from "@shared/contracts/bots";
import type {
  AppPreferences,
  Bootstrap,
  FilterEvaluation,
  ProxyState,
  VersionCatalog,
} from "@shared/contracts/models";
import { DEFAULT_APP_PREFERENCES, DEFAULT_WIKI_URL } from "@shared/contracts/models";
import {
  createDefaultCaptureDetailLevels,
  sanitizeCaptureDetailLevels,
} from "@shared/filters/captureDetail";
import { sanitizeFilterProfilesState } from "@shared/filters/filterProfiles";
import { sanitizeHiddenPacketTypesState } from "@shared/filters/hiddenPackets";
import { createEmptyInterceptSnapshot, sanitizeInterceptSnapshot } from "@shared/intercept";
import { createDefaultMcpUsage, sanitizeMcpUsage } from "@shared/mcp/usage";
import { emptyScriptsSnapshot } from "@shared/scripts";
import {
  createDefaultLogSettings,
  sanitizeLogSettings,
  sanitizeLogStatus,
} from "@shared/settings/logging";
import {
  createDefaultMcpStatus,
  sanitizeMcpSettings,
  sanitizeMcpStatus,
} from "@shared/settings/mcp";
import { sanitizeUiPreferences } from "@shared/settings/uiPreferences";
import { DEFAULT_FOLLOW_TAIL } from "@/renderer/lib/monitor/followTail";
import { DEFAULT_MONITOR_FILTERS, normalizePackets } from "@/renderer/lib/packets/packets";
import { FALLBACK_SETTINGS, normalizeSettings } from "@/renderer/lib/platform/settings";
import { sanitizeScriptsSnapshot } from "@/renderer/lib/scripts/scriptsUi";
import type { AppStoreState, ContentSearchState, PacketMatchesState } from "./appStoreTypes";

const EMPTY_CATALOG: VersionCatalog = { versions: [], defaultVersion: "" };
const STOPPED_PROXY: ProxyState = { status: "stopped", sessionActive: false };
export const MAX_VISIBLE_TOASTS = 4;

export const EMPTY_FILTER_EVALUATION: FilterEvaluation = {
  results: [],
  ignoredPackets: 0,
  ignoredBytes: 0,
  skippedPackets: 0,
  skippedBytes: 0,
};
export const EMPTY_CONTENT_SEARCH: ContentSearchState = {
  query: "",
  status: "idle",
  results: null,
  error: null,
};
export const EMPTY_PACKET_MATCHES: PacketMatchesState = {
  key: null,
  status: "idle",
  data: null,
  error: null,
};

export function normalizePreferences(value: unknown): AppPreferences {
  if (value && typeof value === "object") {
    const raw = value as {
      transferRedirects?: unknown;
      chatSigning?: unknown;
      logging?: unknown;
      ui?: unknown;
      mcp?: unknown;
    };
    const transferRedirects =
      raw.transferRedirects === "ask" ||
      raw.transferRedirects === "allow" ||
      raw.transferRedirects === "deny"
        ? raw.transferRedirects
        : DEFAULT_APP_PREFERENCES.transferRedirects;
    const chatSigning =
      raw.chatSigning === "auto" || raw.chatSigning === "off"
        ? raw.chatSigning
        : DEFAULT_APP_PREFERENCES.chatSigning;
    return {
      transferRedirects,
      chatSigning,
      logging: sanitizeLogSettings(raw.logging),
      ui: sanitizeUiPreferences(raw.ui),
      mcp: sanitizeMcpSettings(raw.mcp),
    };
  }
  return {
    transferRedirects: DEFAULT_APP_PREFERENCES.transferRedirects,
    chatSigning: DEFAULT_APP_PREFERENCES.chatSigning,
    logging: createDefaultLogSettings(),
    ui: sanitizeUiPreferences(DEFAULT_APP_PREFERENCES.ui),
    mcp: sanitizeMcpSettings(DEFAULT_APP_PREFERENCES.mcp),
  };
}

export function buildBootstrapState(
  data: Bootstrap,
): Omit<AppStoreState, "errorDialog" | "toasts"> {
  const accounts = Array.isArray(data.accounts) ? data.accounts : [];
  const catalog: VersionCatalog = {
    versions: Array.isArray(data.catalog?.versions) ? data.catalog.versions : [],
    defaultVersion: data.catalog?.defaultVersion ?? "",
  };
  const settings = normalizeSettings(data.settings, accounts, catalog);

  const proxy: ProxyState = data.proxy ?? STOPPED_PROXY;
  const packets = normalizePackets(Array.isArray(data.packets) ? data.packets : []);
  const profiles = sanitizeFilterProfilesState(data.profiles, catalog.versions);
  const activeProfileId =
    typeof data.activeProfileId === "string" &&
    profiles.some((profile) => profile.id === data.activeProfileId)
      ? data.activeProfileId
      : null;

  return {
    bootStatus: "ready",
    bootError: null,
    view: proxy.status === "listening" ? "monitor" : "home",
    monitorView: "packets",
    captureTransferTab: null,
    catalog,
    accounts,
    settings,
    preferences: normalizePreferences(data.preferences),
    logStatus: sanitizeLogStatus(data.logStatus),
    mcpStatus: sanitizeMcpStatus(data.mcpStatus),
    mcpUsage: sanitizeMcpUsage(data.mcpUsage),
    bots: sanitizeBotServiceSnapshot(data.bots),
    transferRequests: [],
    proxy,
    packets,
    captureGeneration: data.captureGeneration ?? 0,
    wikiUrl: data.wikiUrl?.trim() ? data.wikiUrl : DEFAULT_WIKI_URL,
    selectedPacketId: null,
    selectedInterceptId: null,
    detailCache: {},
    detailLoads: {},
    packetPreviews: {},
    monitorFilters: DEFAULT_MONITOR_FILTERS,
    followTail: DEFAULT_FOLLOW_TAIL,
    filters: Array.isArray(data.filters) ? data.filters : [],
    recentSearches: Array.isArray(data.recentSearches) ? data.recentSearches : [],
    hiddenPacketTypes: sanitizeHiddenPacketTypesState(data.hiddenPacketTypes, catalog.versions),
    detailLevels: sanitizeCaptureDetailLevels(data.detailLevels),
    profiles,
    activeProfileId,
    filterEvaluation: EMPTY_FILTER_EVALUATION,
    filterDraftSeed: null,
    codecs: Array.isArray(data.codecs) ? data.codecs : [],
    scripts: sanitizeScriptsSnapshot(data.scripts),
    intercept: sanitizeInterceptSnapshot(data.intercept),
    appliedSearchQuery: "",
    contentSearch: EMPTY_CONTENT_SEARCH,
    packetMatches: EMPTY_PACKET_MATCHES,
    settingsSync: { status: "idle" },
    microsoftAuthEvent: null,
    addAccountOpen: false,
  };
}

export function createInitialAppState(): AppStoreState {
  return {
    bootStatus: "loading",
    bootError: null,
    view: "home",
    monitorView: "packets",
    captureTransferTab: null,

    catalog: EMPTY_CATALOG,
    accounts: [],
    settings: FALLBACK_SETTINGS,
    preferences: normalizePreferences(DEFAULT_APP_PREFERENCES),
    logStatus: { resolvedDirectory: "", filePath: null, lastError: null },
    mcpStatus: createDefaultMcpStatus(),
    mcpUsage: createDefaultMcpUsage(),
    bots: createEmptyBotServiceSnapshot(),
    transferRequests: [],
    proxy: STOPPED_PROXY,
    packets: [],
    captureGeneration: 0,
    wikiUrl: DEFAULT_WIKI_URL,

    selectedPacketId: null,
    selectedInterceptId: null,
    detailCache: {},
    detailLoads: {},
    packetPreviews: {},
    monitorFilters: DEFAULT_MONITOR_FILTERS,
    followTail: DEFAULT_FOLLOW_TAIL,

    filters: [],
    recentSearches: [],
    hiddenPacketTypes: {},
    detailLevels: createDefaultCaptureDetailLevels(),
    profiles: [],
    activeProfileId: null,
    filterEvaluation: EMPTY_FILTER_EVALUATION,
    filterDraftSeed: null,
    codecs: [],
    scripts: emptyScriptsSnapshot(),
    intercept: createEmptyInterceptSnapshot(),

    appliedSearchQuery: "",
    contentSearch: EMPTY_CONTENT_SEARCH,
    packetMatches: EMPTY_PACKET_MATCHES,

    settingsSync: { status: "idle" },
    errorDialog: { current: null, queue: [] },
    toasts: [],
    microsoftAuthEvent: null,
    addAccountOpen: false,
  };
}
