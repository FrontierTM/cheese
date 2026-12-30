import type { CodecCatalogEntry, PayloadCodecDefinition } from "@shared/codecs";
import type { BotServiceSnapshot } from "@shared/contracts/bots";
import type {
  CaptureExportInput,
  CaptureExportResult,
  CaptureImportMode,
  CaptureImportResult,
} from "@shared/contracts/captureFiles";
import type { ExportTextFileInput, ExportTextFileResult } from "@shared/contracts/exports";
import type {
  Account,
  ActionResult,
  AppError,
  AppPreferences,
  CaptureDetailLevels,
  ConnectionSettings,
  FilterEvaluation,
  FilterProfile,
  FilterProfileInput,
  FilterRule,
  FilterRuleInput,
  HiddenPacketType,
  HiddenPacketTypes,
  HiddenPresetId,
  PacketContentMatches,
  PacketDetail,
  PacketSearchResult,
  PacketSummary,
  ProxyState,
  TransferDecision,
  TransferRequest,
  VersionCatalog,
} from "@shared/contracts/models";
import type { BunMessages } from "@shared/contracts/rpc";
import type {
  InterceptPausedPacket,
  InterceptRule,
  InterceptRuleInput,
  InterceptSnapshot,
} from "@shared/intercept";
import type { McpUsageSnapshot } from "@shared/mcp/usage";
import type { ScriptDefinition, ScriptRecord, ScriptsSnapshot } from "@shared/scripts";
import type { LogStatus } from "@shared/settings/logging";
import type { McpStatus } from "@shared/settings/mcp";
import type { UiPreferences } from "@shared/settings/uiPreferences";
import type { MonitorFilters } from "@/renderer/lib/packets/packets";
import type { SettingsSync } from "./settingsSync";

export type AppStoreSet = (
  partial: Partial<AppStore> | ((state: AppStore) => Partial<AppStore>),
) => void;

export type AppStoreGet = () => AppStore;

export type AppView = "home" | "monitor";
/** Sub-views inside the Monitor stage: packet workbench, stats, entities, filters, codecs, scripts, intercept, or settings. */
export type MonitorView =
  "packets" | "stats" | "entities" | "filters" | "codecs" | "scripts" | "intercept" | "settings";
export type BootStatus = "loading" | "ready" | "error";
export type ToastKind = "success" | "error" | "info";

export type ContentSearchStatus = "idle" | "searching" | "ready" | "error";

export interface ContentSearchState {
  /** Trimmed query the current status/results belong to. */
  query: string;
  status: ContentSearchStatus;
  results: Record<number, PacketSearchResult> | null;
  error: AppError | null;
}

export type PacketMatchesStatus = "idle" | "loading" | "ready" | "error";

export interface PacketMatchesState {
  /** `${packetId}\u0000${trimmedQuery}` this state belongs to. */
  key: string | null;
  status: PacketMatchesStatus;
  data: PacketContentMatches | null;
  error: AppError | null;
}

/** One-shot request from Monitor's "Save as filter" to open the Filters editor prefilled. */
export interface FilterDraftSeed {
  query: string;
  nonce: number;
}

export interface ToastItem {
  id: number;
  kind: ToastKind;
  title: string;
  description?: string;
  durationMs: number;
}

export type ToastInput = Omit<ToastItem, "id" | "durationMs"> & { durationMs?: number };

export type DetailLoadState = { status: "loading" } | { status: "error"; error: AppError };

export interface MicrosoftAuthEvent {
  seq: number;
  payload: BunMessages["microsoftAuthUpdated"];
}

export interface ErrorDialogState {
  current: AppError | null;
  queue: AppError[];
}

export interface OpenInMonitorOptions {
  /** Filters merged into the packet list before it opens. */
  filters?: Partial<MonitorFilters>;
  /** Packet to select and load in the detail panel, or `null` to clear the selection. */
  packetId: number | null;
}

export interface AppStoreState {
  bootStatus: BootStatus;
  bootError: AppError | null;
  view: AppView;
  monitorView: MonitorView;
  /** Open Capture files modal tab, or null when closed. Mounted at App level. */
  captureTransferTab: "export" | "import" | null;

  catalog: VersionCatalog;
  accounts: Account[];
  settings: ConnectionSettings;
  preferences: AppPreferences;
  logStatus: LogStatus;
  mcpStatus: McpStatus;
  mcpUsage: McpUsageSnapshot;
  bots: BotServiceSnapshot;
  transferRequests: TransferRequest[];
  proxy: ProxyState;
  packets: PacketSummary[];
  captureGeneration: number;
  wikiUrl: string;

  selectedPacketId: number | null;
  /** Selected held packet (paused or queued) shown in Monitor's detail panel. */
  selectedInterceptId: string | null;
  detailCache: Record<number, PacketDetail>;
  detailLoads: Record<number, DetailLoadState>;
  packetPreviews: Record<number, string>;
  monitorFilters: MonitorFilters;
  /** Whether Monitor keeps the newest visible packet in view as packets arrive. */
  followTail: boolean;

  filters: FilterRule[];
  recentSearches: string[];
  hiddenPacketTypes: HiddenPacketTypes;
  detailLevels: CaptureDetailLevels;
  profiles: FilterProfile[];
  activeProfileId: string | null;
  filterEvaluation: FilterEvaluation;
  filterDraftSeed: FilterDraftSeed | null;
  codecs: CodecCatalogEntry[];
  scripts: ScriptsSnapshot;
  intercept: InterceptSnapshot;

  /** Last query without blocking errors; drives list filtering, search, and matches. */
  appliedSearchQuery: string;
  contentSearch: ContentSearchState;
  packetMatches: PacketMatchesState;

  settingsSync: SettingsSync;
  errorDialog: ErrorDialogState;
  toasts: ToastItem[];
  microsoftAuthEvent: MicrosoftAuthEvent | null;
  addAccountOpen: boolean;
}

export interface AppStoreActions {
  bootstrap: () => Promise<void>;
  setDraft: (patch: Partial<ConnectionSettings>) => void;
  selectAccount: (id: string) => void;
  applyAccountAdded: (account: Account, settings: ConnectionSettings) => void;
  deleteAccount: (id: string) => Promise<boolean>;
  startListening: (settings: ConnectionSettings) => Promise<ActionResult<{ proxy: ProxyState }>>;
  updatePreferences: (
    update: (current: AppPreferences) => AppPreferences,
  ) => Promise<
    ActionResult<{ preferences: AppPreferences; logStatus: LogStatus; mcpStatus: McpStatus }>
  >;
  /** Persist a partial interface-preference update (scale or Monitor split width). */
  saveUiPreferences: (patch: Partial<UiPreferences>) => Promise<boolean>;
  respondTransfer: (requestId: string, decision: TransferDecision) => Promise<boolean>;
  applyProxy: (proxy: ProxyState) => void;
  setView: (view: AppView) => void;
  setMonitorView: (view: MonitorView) => void;
  /** Switch to the packet workbench with optional filters and a selected packet. */
  openInMonitor: (options: OpenInMonitorOptions) => void;
  openCaptureTransfer: (tab: "export" | "import") => void;
  closeCaptureTransfer: () => void;
  /** Open (or focus) the separate live game view window. */
  openLiveView: () => Promise<boolean>;

  selectPacket: (id: number | null) => void;
  selectInterceptPacket: (id: string | null) => void;
  loadPacketDetail: (id: number, force?: boolean) => Promise<void>;
  ensurePacketPreviews: (ids: number[]) => void;
  deletePacket: (id: number) => Promise<void>;
  clearPackets: () => Promise<boolean>;
  savePacket: (
    id: number,
    directory?: string,
  ) => Promise<ActionResult<{ path: string; filename: string; directory: string }>>;
  exportCapture: (input: CaptureExportInput) => Promise<ActionResult<CaptureExportResult>>;
  pickCaptureFile: () => Promise<ActionResult<{ path: string | null; filename: string | null }>>;
  pickExportDirectory: (startingFolder?: string) => Promise<ActionResult<{ path: string | null }>>;
  writeExportFile: (input: ExportTextFileInput) => Promise<ActionResult<ExportTextFileResult>>;
  importCapture: (input: {
    path: string;
    mode: CaptureImportMode;
  }) => Promise<ActionResult<CaptureImportResult>>;
  resendPacket: (id: number) => Promise<void>;

  setMonitorFilters: (patch: Partial<MonitorFilters>) => void;
  setFollowTail: (followTail: boolean) => void;
  syncSearchQuery: (raw: string) => void;
  searchContent: (query: string) => Promise<void>;
  loadPacketMatches: (packetId: number, query: string) => Promise<void>;

  evaluateFilters: () => Promise<void>;
  saveFilter: (
    id: string | null,
    input: FilterRuleInput,
  ) => Promise<
    ActionResult<{
      filter: FilterRule;
      filters: FilterRule[];
      profiles: FilterProfile[];
      activeProfileId: string | null;
    }>
  >;
  deleteFilter: (id: string) => Promise<
    ActionResult<{
      filters: FilterRule[];
      profiles: FilterProfile[];
      activeProfileId: string | null;
    }>
  >;
  setFilterEnabled: (id: string, enabled: boolean) => Promise<boolean>;
  importFilters: (
    rules: FilterRuleInput[],
    mode: "merge" | "replace",
  ) => Promise<
    ActionResult<{
      filters: FilterRule[];
      imported: number;
      skipped: string[];
      profiles: FilterProfile[];
      activeProfileId: string | null;
    }>
  >;
  seedFilterDraft: (query: string) => void;
  consumeFilterDraftSeed: () => void;
  recordRecentSearch: (query: string) => void;
  clearRecentSearches: () => void;
  setHiddenPacketTypes: (
    version: string,
    entries: HiddenPacketType[],
  ) => Promise<
    ActionResult<{
      hiddenPacketTypes: HiddenPacketTypes;
      profiles: FilterProfile[];
      activeProfileId: string | null;
    }>
  >;
  applyHiddenPreset: (
    version: string,
    preset: HiddenPresetId,
  ) => Promise<
    ActionResult<{
      hiddenPacketTypes: HiddenPacketTypes;
      profiles: FilterProfile[];
      activeProfileId: string | null;
    }>
  >;
  clearHiddenPacketTypes: (versions?: string[]) => Promise<
    ActionResult<{
      hiddenPacketTypes: HiddenPacketTypes;
      profiles: FilterProfile[];
      activeProfileId: string | null;
    }>
  >;
  hidePacketType: (packet: PacketSummary) => Promise<boolean>;
  setCaptureDetailLevels: (detailLevels: CaptureDetailLevels) => Promise<
    ActionResult<{
      detailLevels: CaptureDetailLevels;
      profiles: FilterProfile[];
      activeProfileId: string | null;
    }>
  >;
  createFilterProfile: (input: FilterProfileInput) => Promise<
    ActionResult<{
      profile: FilterProfile;
      profiles: FilterProfile[];
      activeProfileId: string | null;
    }>
  >;
  duplicateFilterProfile: (id: string) => Promise<
    ActionResult<{
      profile: FilterProfile;
      profiles: FilterProfile[];
      activeProfileId: string | null;
    }>
  >;
  updateFilterProfile: (
    id: string,
    input: FilterProfileInput,
  ) => Promise<
    ActionResult<{
      profile: FilterProfile;
      profiles: FilterProfile[];
      activeProfileId: string | null;
    }>
  >;
  deleteFilterProfile: (id: string) => Promise<
    ActionResult<{
      profiles: FilterProfile[];
      activeProfileId: string | null;
    }>
  >;
  activateFilterProfile: (id: string) => Promise<
    ActionResult<{
      filters: FilterRule[];
      hiddenPacketTypes: HiddenPacketTypes;
      detailLevels: CaptureDetailLevels;
      profiles: FilterProfile[];
      activeProfileId: string | null;
    }>
  >;
  overwriteFilterProfile: (id: string) => Promise<
    ActionResult<{
      profile: FilterProfile;
      profiles: FilterProfile[];
      activeProfileId: string | null;
    }>
  >;

  importCodecs: (
    manifest: string,
    mode: "merge" | "replace",
  ) => Promise<ActionResult<{ codecs: CodecCatalogEntry[]; imported: number; skipped: string[] }>>;
  saveCodec: (
    codec: PayloadCodecDefinition,
    originalId: string | null,
  ) => Promise<ActionResult<{ codecs: CodecCatalogEntry[]; codec: CodecCatalogEntry }>>;
  deleteCodec: (id: string) => Promise<ActionResult<{ codecs: CodecCatalogEntry[] }>>;
  setCodecEnabled: (id: string, enabled: boolean) => Promise<boolean>;

  saveScript: (
    script: ScriptDefinition,
    originalId: string | null,
  ) => Promise<ActionResult<{ script: ScriptRecord; snapshot: ScriptsSnapshot }>>;
  deleteScript: (id: string) => Promise<ActionResult<{ snapshot: ScriptsSnapshot }>>;
  setScriptEnabled: (
    id: string,
    enabled: boolean,
  ) => Promise<ActionResult<{ snapshot: ScriptsSnapshot }>>;
  clearScriptLogs: (scriptId?: string | null) => Promise<void>;

  setInterceptEnabled: (enabled: boolean) => Promise<ActionResult<{ snapshot: InterceptSnapshot }>>;
  saveInterceptRule: (
    rule: InterceptRuleInput,
    originalId: string | null,
  ) => Promise<ActionResult<{ rule: InterceptRule; snapshot: InterceptSnapshot }>>;
  deleteInterceptRule: (id: string) => Promise<ActionResult<{ snapshot: InterceptSnapshot }>>;
  setInterceptRuleEnabled: (
    id: string,
    enabled: boolean,
  ) => Promise<ActionResult<{ snapshot: InterceptSnapshot }>>;
  loadInterceptedPacket: (id: string) => Promise<ActionResult<{ packet: InterceptPausedPacket }>>;
  forwardInterceptPacket: (
    id: string,
    dataJson?: string | null,
    unsafe?: boolean,
  ) => Promise<ActionResult<{ snapshot: InterceptSnapshot }>>;
  dropInterceptPacket: (id: string) => Promise<ActionResult<{ snapshot: InterceptSnapshot }>>;

  setAddAccountOpen: (open: boolean) => void;
  pushToast: (input: ToastInput) => void;
  dismissToast: (id: number) => void;
  showError: (error: AppError) => void;
  dismissError: () => void;
  openExternal: (url: string) => Promise<boolean>;

  handlePacketsAdded: (payload: BunMessages["packetsAdded"]) => void;
  handlePacketsRemoved: (payload: BunMessages["packetsRemoved"]) => void;
  handleProxyStateChanged: (payload: BunMessages["proxyStateChanged"]) => void;
  handleTransferRequested: (payload: BunMessages["transferRequested"]) => void;
  handleTransferRequestResolved: (payload: BunMessages["transferRequestResolved"]) => void;
  handleMicrosoftAuthUpdated: (payload: BunMessages["microsoftAuthUpdated"]) => void;
  handleErrorOccurred: (payload: BunMessages["errorOccurred"]) => void;
  handleFilterAlerts: (payload: BunMessages["filterAlerts"]) => void;
  handleFilterIgnored: (payload: BunMessages["filterIgnored"]) => void;
  handleFilterConfigReloaded: (payload: BunMessages["filterConfigReloaded"]) => void;
  handleFilterConfigReloadError: (payload: BunMessages["filterConfigReloadError"]) => void;
  handleLogError: (payload: BunMessages["logError"]) => void;
  handleScriptsChanged: (payload: BunMessages["scriptsChanged"]) => void;
  handleScriptLogs: (payload: BunMessages["scriptLogs"]) => void;
  handleInterceptChanged: (payload: BunMessages["interceptChanged"]) => void;
  handleMcpUsageChanged: (payload: BunMessages["mcpUsageChanged"]) => void;
  handleBotsChanged: (payload: BunMessages["botsChanged"]) => void;
}

export interface AppStore extends AppStoreState, AppStoreActions {}
