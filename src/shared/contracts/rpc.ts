import type { CodecCatalogEntry, PayloadCodecDefinition } from "@shared/codecs";
import type { BotServiceSnapshot } from "@shared/contracts/bots";
import type {
  InterceptPausedPacket,
  InterceptRule,
  InterceptRuleInput,
  InterceptSnapshot,
} from "@shared/intercept";
import type {
  LiveViewRenderResponse,
  LiveViewSettings,
  LiveViewState,
} from "@shared/live/liveView";
import type { McpUsageSnapshot } from "@shared/mcp/usage";
import type {
  ScriptDefinition,
  ScriptLogEntry,
  ScriptRecord,
  ScriptsSnapshot,
} from "@shared/scripts";
import type { LogStatus } from "@shared/settings/logging";
import type { McpStatus } from "@shared/settings/mcp";
import type { RPCSchema } from "electrobun/rpc";
import type {
  CaptureExportInput,
  CaptureExportResult,
  CaptureImportInput,
  CaptureImportResult,
} from "./captureFiles";
import type { ExportTextFileInput, ExportTextFileResult } from "./exports";
import type {
  Account,
  ActionResult,
  AppPreferences,
  Bootstrap,
  CaptureDetailLevels,
  ConnectionSettings,
  FilterAlertHit,
  FilterEvaluation,
  FilterFileSnapshot,
  FilterProfile,
  FilterProfileInput,
  FilterRule,
  FilterRuleInput,
  HiddenPacketType,
  HiddenPacketTypes,
  HiddenPresetId,
  MicrosoftDeviceCode,
  MicrosoftProfileSummary,
  PacketContentMatches,
  PacketDetail,
  PacketRowPreview,
  PacketSummary,
  PacketTypeInfo,
  PacketWikiTarget,
  ProxyState,
  SearchPacketsData,
  TransferDecision,
  TransferRequest,
} from "./models";

export type BunRequests = {
  getBootstrap: { params: Record<string, never>; response: Bootstrap };
  startListening: {
    params: { settings: ConnectionSettings };
    response: ActionResult<{ proxy: ProxyState }>;
  };
  respondTransfer: {
    params: { requestId: string; decision: TransferDecision };
    response: ActionResult<{ decision: TransferDecision; preferences: AppPreferences }>;
  };
  stopListening: { params: Record<string, never>; response: ActionResult<{ proxy: ProxyState }> };
  updateSettings: {
    params: { settings: ConnectionSettings };
    response: ActionResult<{ settings: ConnectionSettings }>;
  };
  updatePreferences: {
    params: { preferences: AppPreferences };
    response: ActionResult<{
      preferences: AppPreferences;
      logStatus: LogStatus;
      mcpStatus: McpStatus;
    }>;
  };
  addOfflineAccount: {
    params: { username: string };
    response: ActionResult<{ account: Account; settings: ConnectionSettings }>;
  };
  microsoftAuthStart: {
    params: Record<string, never>;
    response: ActionResult<MicrosoftDeviceCode>;
  };
  microsoftAuthSave: {
    params: { flowId: string };
    response: ActionResult<{ account: Account; settings: ConnectionSettings }>;
  };
  microsoftAuthCancel: {
    params: { flowId: string };
    response: ActionResult<{ cancelled: true }>;
  };
  deleteAccount: {
    params: { id: string };
    response: ActionResult<{ settings: ConnectionSettings }>;
  };
  getPacketDetail: {
    params: { id: number };
    response: ActionResult<{ detail: PacketDetail | null }>;
  };
  getPacketPreviews: {
    params: { ids: number[] };
    response: ActionResult<{ previews: PacketRowPreview[] }>;
  };
  getPacketFullJson: {
    params: { id: number };
    response: ActionResult<{ json: string; length: number }>;
  };
  getPacketFullHex: {
    params: { id: number };
    response: ActionResult<{ hexDump: string; rawHex: string; byteLength: number }>;
  };
  getPacketFieldMap: {
    params: { id: number };
    response: ActionResult<{ fieldMap: import("./models").PacketFieldMap | null }>;
  };
  getPacketWikiTarget: {
    params: { id: number };
    response: ActionResult<{ target: PacketWikiTarget }>;
  };
  deletePacket: {
    params: { id: number };
    response: ActionResult<{ deleted: boolean }>;
  };
  clearPackets: {
    params: Record<string, never>;
    response: ActionResult<{ cleared: number }>;
  };
  savePacket: {
    params: { id: number; directory?: string };
    response: ActionResult<{ path: string; filename: string; directory: string }>;
  };
  pickCaptureFile: {
    params: Record<string, never>;
    response: ActionResult<{ path: string | null; filename: string | null }>;
  };
  pickExportDirectory: {
    params: { startingFolder?: string };
    response: ActionResult<{ path: string | null }>;
  };
  exportCapture: {
    params: CaptureExportInput;
    response: ActionResult<CaptureExportResult>;
  };
  writeExportFile: {
    params: ExportTextFileInput;
    response: ActionResult<ExportTextFileResult>;
  };
  importCapture: {
    params: CaptureImportInput;
    response: ActionResult<CaptureImportResult>;
  };
  resendPacket: {
    params: { id: number };
    response: ActionResult<{ resent: true }>;
  };
  searchPackets: {
    params: { query: string };
    response: ActionResult<SearchPacketsData>;
  };
  getPacketMatches: {
    params: { id: number; query: string };
    response: ActionResult<PacketContentMatches>;
  };
  evaluateFilters: {
    params: Record<string, never>;
    response: ActionResult<FilterEvaluation>;
  };
  createFilter: {
    params: { filter: FilterRuleInput };
    response: ActionResult<{
      filter: FilterRule;
      filters: FilterRule[];
      profiles: FilterProfile[];
      activeProfileId: string | null;
    }>;
  };
  updateFilter: {
    params: { id: string; filter: FilterRuleInput };
    response: ActionResult<{
      filter: FilterRule;
      filters: FilterRule[];
      profiles: FilterProfile[];
      activeProfileId: string | null;
    }>;
  };
  deleteFilter: {
    params: { id: string };
    response: ActionResult<{
      filters: FilterRule[];
      profiles: FilterProfile[];
      activeProfileId: string | null;
    }>;
  };
  setFilterEnabled: {
    params: { id: string; enabled: boolean };
    response: ActionResult<{
      filters: FilterRule[];
      profiles: FilterProfile[];
      activeProfileId: string | null;
    }>;
  };
  importFilters: {
    params: { rules: FilterRuleInput[]; mode: "merge" | "replace" };
    response: ActionResult<{
      filters: FilterRule[];
      imported: number;
      skipped: string[];
      profiles: FilterProfile[];
      activeProfileId: string | null;
    }>;
  };
  saveRecentSearches: {
    params: { recents: string[] };
    response: ActionResult<{ recentSearches: string[] }>;
  };
  getPacketTypes: {
    params: { version: string };
    response: ActionResult<{ version: string; types: PacketTypeInfo[] }>;
  };
  setHiddenPacketTypes: {
    params: { version: string; entries: HiddenPacketType[] };
    response: ActionResult<{
      hiddenPacketTypes: HiddenPacketTypes;
      profiles: FilterProfile[];
      activeProfileId: string | null;
    }>;
  };
  applyHiddenPreset: {
    params: { version: string; preset: HiddenPresetId };
    response: ActionResult<{
      hiddenPacketTypes: HiddenPacketTypes;
      profiles: FilterProfile[];
      activeProfileId: string | null;
    }>;
  };
  clearHiddenPacketTypes: {
    params: { versions?: string[] };
    response: ActionResult<{
      hiddenPacketTypes: HiddenPacketTypes;
      profiles: FilterProfile[];
      activeProfileId: string | null;
    }>;
  };
  setCaptureDetailLevels: {
    params: { detailLevels: CaptureDetailLevels };
    response: ActionResult<{
      detailLevels: CaptureDetailLevels;
      profiles: FilterProfile[];
      activeProfileId: string | null;
    }>;
  };
  createFilterProfile: {
    params: { profile: FilterProfileInput };
    response: ActionResult<{
      profile: FilterProfile;
      profiles: FilterProfile[];
      activeProfileId: string | null;
    }>;
  };
  duplicateFilterProfile: {
    params: { id: string };
    response: ActionResult<{
      profile: FilterProfile;
      profiles: FilterProfile[];
      activeProfileId: string | null;
    }>;
  };
  updateFilterProfile: {
    params: { id: string; profile: FilterProfileInput };
    response: ActionResult<{
      profile: FilterProfile;
      profiles: FilterProfile[];
      activeProfileId: string | null;
    }>;
  };
  deleteFilterProfile: {
    params: { id: string };
    response: ActionResult<{
      profiles: FilterProfile[];
      activeProfileId: string | null;
    }>;
  };
  activateFilterProfile: {
    params: { id: string };
    response: ActionResult<{
      filters: FilterRule[];
      hiddenPacketTypes: HiddenPacketTypes;
      detailLevels: CaptureDetailLevels;
      profiles: FilterProfile[];
      activeProfileId: string | null;
    }>;
  };
  overwriteFilterProfile: {
    params: { id: string };
    response: ActionResult<{
      profile: FilterProfile;
      profiles: FilterProfile[];
      activeProfileId: string | null;
    }>;
  };
  importCodecs: {
    params: { manifest: string; mode: "merge" | "replace" };
    response: ActionResult<{ codecs: CodecCatalogEntry[]; imported: number; skipped: string[] }>;
  };
  saveCodec: {
    params: { codec: PayloadCodecDefinition; originalId: string | null };
    response: ActionResult<{ codecs: CodecCatalogEntry[]; codec: CodecCatalogEntry }>;
  };
  deleteCodec: {
    params: { id: string };
    response: ActionResult<{ codecs: CodecCatalogEntry[] }>;
  };
  setCodecEnabled: {
    params: { id: string; enabled: boolean };
    response: ActionResult<{ codecs: CodecCatalogEntry[] }>;
  };
  getScripts: { params: Record<string, never>; response: ScriptsSnapshot };
  saveScript: {
    params: { script: ScriptDefinition; originalId: string | null };
    response: ActionResult<{ script: ScriptRecord; snapshot: ScriptsSnapshot }>;
  };
  deleteScript: {
    params: { id: string };
    response: ActionResult<{ snapshot: ScriptsSnapshot }>;
  };
  setScriptEnabled: {
    params: { id: string; enabled: boolean };
    response: ActionResult<{ snapshot: ScriptsSnapshot }>;
  };
  clearScriptLogs: {
    params: { scriptId?: string | null };
    response: ActionResult<{ snapshot: ScriptsSnapshot }>;
  };
  setInterceptEnabled: {
    params: { enabled: boolean };
    response: ActionResult<{ snapshot: InterceptSnapshot }>;
  };
  saveInterceptRule: {
    params: { rule: InterceptRuleInput; originalId: string | null };
    response: ActionResult<{ rule: InterceptRule; snapshot: InterceptSnapshot }>;
  };
  deleteInterceptRule: {
    params: { id: string };
    response: ActionResult<{ snapshot: InterceptSnapshot }>;
  };
  setInterceptRuleEnabled: {
    params: { id: string; enabled: boolean };
    response: ActionResult<{ snapshot: InterceptSnapshot }>;
  };
  getInterceptPacket: {
    params: { id: string };
    response: ActionResult<{ packet: InterceptPausedPacket }>;
  };
  forwardInterceptPacket: {
    params: { id: string; dataJson?: string | null; unsafe?: boolean };
    response: ActionResult<{ snapshot: InterceptSnapshot }>;
  };
  dropInterceptPacket: {
    params: { id: string };
    response: ActionResult<{ snapshot: InterceptSnapshot }>;
  };
  copyText: {
    params: { text: string };
    response: ActionResult<{ copied: true }>;
  };
  openExternal: {
    params: { url: string };
    response: ActionResult<{ opened: boolean }>;
  };
  openLiveView: {
    params: Record<string, never>;
    response: ActionResult<{ opened: boolean }>;
  };
  windowControl: {
    params: { action: import("./models").WindowControlAction };
    response: { maximized: boolean };
  };
  setTitleBarMaxOverlay: {
    params: {
      rect: {
        top: number;
        right: number;
        width: number;
        height: number;
      } | null;
    };
    response: { ok: boolean };
  };
};

export type BunMessages = {
  packetsAdded: { generation: number; packets: PacketSummary[] };
  packetsRemoved: {
    generation: number;
    ids: number[];
    reason: "evicted" | "deleted" | "cleared";
  };
  proxyStateChanged: { proxy: ProxyState };
  transferRequested: TransferRequest;
  transferRequestResolved: { requestId: string; decision: TransferDecision };
  microsoftAuthUpdated:
    | { flowId: string; state: "success"; profile: MicrosoftProfileSummary }
    | { flowId: string; state: "error"; error: { message: string } };
  errorOccurred: { error: import("./models").AppError };
  filterAlerts: { alerts: FilterAlertHit[] };
  filterIgnored: {
    ignoredPackets: number;
    ignoredBytes: number;
    skippedPackets: number;
    skippedBytes: number;
  };
  filterConfigReloaded: FilterFileSnapshot & { reloadedAt: number };
  filterConfigReloadError: { message: string; timestamp: number };
  logError: { message: string; timestamp: number };
  titleBarOverlay: { hovered: boolean; pressed: boolean };
  scriptsChanged: { snapshot: ScriptsSnapshot };
  scriptLogs: { entries: ScriptLogEntry[] };
  interceptChanged: { snapshot: InterceptSnapshot };
  mcpUsageChanged: { usage: McpUsageSnapshot };
  botsChanged: { snapshot: BotServiceSnapshot };
};

export type WebviewMessages = Record<string, never>;

export type CheeseRPC = {
  bun: RPCSchema<{
    requests: BunRequests;
    messages: BunMessages;
  }>;
  webview: RPCSchema<{
    requests: Record<string, never>;
    messages: WebviewMessages;
  }>;
};

/** RPC surface of the separate live view window (loaded from `live.html`). */
export type LiveViewRequests = {
  getLiveViewState: { params: Record<string, never>; response: LiveViewState };
  updateLiveViewSettings: {
    params: { settings: LiveViewSettings };
    response: ActionResult<{ settings: LiveViewSettings }>;
  };
  renderLiveFrame: { params: Record<string, never>; response: LiveViewRenderResponse };
};

export type LiveViewRPC = {
  bun: RPCSchema<{
    requests: LiveViewRequests;
    messages: Record<string, never>;
  }>;
  webview: RPCSchema<{
    requests: Record<string, never>;
    messages: Record<string, never>;
  }>;
};
