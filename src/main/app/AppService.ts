import { join } from "node:path";
import type { CodecCatalogEntry } from "@shared/codecs";
import type { CaptureExportResult, CaptureImportResult } from "@shared/contracts/captureFiles";
import type { ExportTextFileResult } from "@shared/contracts/exports";
import {
  type Account,
  type ActionResult,
  type AppError,
  type AppPreferences,
  type Bootstrap,
  type ConnectionSettings,
  type FilterFileSnapshot,
  type PacketSummary,
  type ProxyState,
  type TransferDecision,
  type TransferRequest,
  DEFAULT_WIKI_URL as WIKI_URL,
} from "@shared/contracts/models";
import type { BunMessages } from "@shared/contracts/rpc";
import type { InterceptSnapshot } from "@shared/intercept";
import type {
  LiveViewRenderResponse,
  LiveViewSettings,
  LiveViewState,
} from "@shared/live/liveView";
import type { McpUsageSnapshot } from "@shared/mcp/usage";
import type {
  ScriptSendPacketRequest,
  ScriptSendPacketResult,
  ScriptsSnapshot,
} from "@shared/scripts";
import type { LogStatus } from "@shared/settings/logging";
import type { McpStatus } from "@shared/settings/mcp";
import {
  AccountService,
  type MicrosoftAuthFactory,
  type MicrosoftAuthUpdate,
} from "@/main/accounts/AccountService";
import { fail, ok } from "@/main/actionResult";
import { AccountActionsService } from "@/main/app/accounts/AccountActionsService";
import { CaptureTransferService } from "@/main/app/capture/CaptureTransferService";
import { AppLoggingService } from "@/main/app/logging/AppLoggingService";
import { PacketActionsService } from "@/main/app/packets/PacketActionsService";
import { PacketInspectionService } from "@/main/app/packets/PacketInspectionService";
import { ProxyLifecycleService } from "@/main/app/proxy/ProxyLifecycleService";
import { AppSettingsService } from "@/main/app/settings/AppSettingsService";
import { TransferRequestBroker } from "@/main/app/transfer/transferRequests";
import { ActiveSessionService } from "@/main/bots/ActiveSessionService";
import { BotService } from "@/main/bots/BotService";
import { GuiDebugService } from "@/main/bots/gui/GuiDebugService";
import { RenderService } from "@/main/bots/RenderService";
import { SessionPacketMonitor } from "@/main/bots/SessionPacketMonitor";
import { SessionRenderService } from "@/main/bots/SessionRenderService";
import type { BotFactory, BotServiceSnapshot } from "@/main/bots/types";
import { PacketStore, type PacketStoreEvent, type StoredPacket } from "@/main/capture/PacketStore";
import { CodecManager } from "@/main/codecs/CodecManager";
import { FilterService } from "@/main/filters/FilterService";
import { InterceptService } from "@/main/intercept/InterceptService";
import { LiveViewService } from "@/main/live/LiveViewService";
import { McpService } from "@/main/mcp/McpService";
import { getVersionCatalog } from "@/main/protocol/catalog";
import type { SessionStartInfo } from "@/main/proxy/ProxyServer";
import type { SrvResolver } from "@/main/proxy/targetResolver";
import { createJoinClient, type SessionJoinClient } from "@/main/proxy/upstreamEncryption";
import { ScriptService } from "@/main/scripts/ScriptService";
import { AccountStore } from "@/main/storage/AppStorage";

export type OutboundMessage = {
  [K in keyof BunMessages]: { type: K; payload: BunMessages[K] };
}[keyof BunMessages];

export interface AppServiceOptions {
  dataDir: string;
  downloadsDir: string;
  emit: (message: OutboundMessage) => void;
  now?: () => number;
  authFactory?: MicrosoftAuthFactory;
  joinServerFactory?: () => SessionJoinClient;
  /** DNS SRV resolver, injectable for tests; defaults to node:dns/promises. */
  resolveSrv?: SrvResolver;
  /** Best-effort native desktop notification sink (Electrobun's showNotification in the app). */
  notifyDesktop?: (notification: { title: string; body: string }) => void;
  /** Poll interval for external `filters.json` edits; 0 disables hot reload. */
  configWatchIntervalMs?: number;
  /** Injectable Mineflayer bot factory for tests; defaults to mineflayer.createBot. */
  botFactory?: BotFactory;
  /** Optional bedrock-samples checkout used for player/mob rendering in screenshots. */
  botRenderAssetsPath?: string | null;
}

export class AppService {
  private readonly accountStore: AccountStore;
  private readonly accountService: AccountService;
  private readonly appSettings: AppSettingsService;
  private readonly logging: AppLoggingService;
  private readonly packetStore: PacketStore;
  private readonly packetInspection: PacketInspectionService;
  private readonly packetActions: PacketActionsService;
  private readonly filterService: FilterService;
  private readonly codecs: CodecManager;
  private readonly catalog = getVersionCatalog();
  private readonly now: () => number;
  private readonly joinServerFactory: () => SessionJoinClient;
  private readonly resolveSrv?: SrvResolver;

  private readonly transferRequests: TransferRequestBroker;
  private readonly proxyLifecycle: ProxyLifecycleService;
  private readonly scriptService: ScriptService;
  private readonly interceptService: InterceptService;
  private readonly accountActions: AccountActionsService;
  private readonly captureTransfer: CaptureTransferService;
  private readonly packetMonitor: SessionPacketMonitor;
  private readonly guiDebug: GuiDebugService;
  private readonly renderService: RenderService;
  private readonly sessionRender: SessionRenderService;
  private readonly bots: BotService;
  private readonly activeSession: ActiveSessionService;
  private readonly liveView: LiveViewService;
  private readonly mcp: McpService;
  /** Import applies atomically and returns the full snapshot in its RPC response. */
  private suppressPacketStoreEvents = false;

  constructor(private readonly options: AppServiceOptions) {
    this.now = options.now ?? (() => Date.now());
    this.joinServerFactory = options.joinServerFactory ?? (() => createJoinClient());
    this.resolveSrv = options.resolveSrv;
    this.transferRequests = new TransferRequestBroker({
      onRequested: (request) => this.emit("transferRequested", request),
      onResolved: (requestId, decision) =>
        this.emit("transferRequestResolved", { requestId, decision }),
    });
    this.accountStore = new AccountStore(options.dataDir);
    this.accountService = new AccountService(
      this.accountStore,
      join(options.dataDir, "microsoft-auth"),
      (update) => this.onMicrosoftAuthUpdate(update),
      options.authFactory,
    );
    this.appSettings = new AppSettingsService({
      dataDir: options.dataDir,
      catalog: this.catalog,
      listAccounts: () => this.accountService.list(),
    });
    this.logging = new AppLoggingService({
      dataDir: options.dataDir,
      now: this.now,
      initialLogging: this.appSettings.getPreferences().logging,
      onLogError: (message, timestamp) => this.emit("logError", { message, timestamp }),
    });
    this.packetStore = new PacketStore({
      onEvent: (event) => this.onPacketStoreEvent(event),
    });
    this.packetInspection = new PacketInspectionService(this.packetStore);
    this.filterService = new FilterService({
      dataDir: options.dataDir,
      allowedVersions: this.catalog.versions,
      packetStore: this.packetStore,
      now: this.now,
      emit: (type, payload) => this.emit(type, payload),
      notifyDesktop: options.notifyDesktop,
      onPacketStored: (record, summary, detailLevel) =>
        this.logging.logCapturedPacket(
          record,
          summary,
          detailLevel,
          this.appSettings.getPreferences().logging.includeDecoded,
        ),
      configWatchIntervalMs: options.configWatchIntervalMs,
    });
    this.captureTransfer = new CaptureTransferService({
      packetStore: this.packetStore,
      downloadsDir: options.downloadsDir,
      now: this.now,
      resetCapturePolicyState: () => this.filterService.resetCapturePolicyState(),
      setSuppressStoreEvents: (suppressed) => {
        this.suppressPacketStoreEvents = suppressed;
      },
    });
    this.codecs = new CodecManager(options.dataDir, this.now);
    this.interceptService = new InterceptService({
      dataDir: options.dataDir,
      now: this.now,
      onChanged: (snapshot) => this.emit("interceptChanged", { snapshot }),
    });
    this.packetMonitor = new SessionPacketMonitor({ now: this.now });
    this.guiDebug = new GuiDebugService(this.packetMonitor, this.now);
    this.renderService = new RenderService({
      dataDir: options.dataDir,
      downloadsDir: options.downloadsDir,
      now: this.now,
      getPreferredVersion: () => this.appSettings.getSettings().version,
      bedrockSamplesPath: options.botRenderAssetsPath ?? null,
    });
    this.sessionRender = new SessionRenderService({
      dataDir: options.dataDir,
      downloadsDir: options.downloadsDir,
      now: this.now,
      bedrockSamplesPath: options.botRenderAssetsPath ?? null,
      renderService: this.renderService,
      packetMonitor: this.packetMonitor,
      sendServerPacket: (name, data) =>
        this.proxyLifecycle.sendSessionControl("outgoing", name, data),
      sendClientPacket: (name, data) =>
        this.proxyLifecycle.sendSessionControl("incoming", name, data),
      sendClientInjection: (name, data) =>
        this.proxyLifecycle.sendSessionClientInjection(name, data),
      sendRawPacket: (raw) => this.proxyLifecycle.sendSessionRaw(raw),
      sendChat: (text) => this.proxyLifecycle.sendSessionChat(text),
    });
    this.proxyLifecycle = new ProxyLifecycleService({
      now: this.now,
      allowedVersions: this.catalog.versions,
      accountService: this.accountService,
      transferRequests: this.transferRequests,
      getPreferences: () => this.appSettings.getPreferences(),
      saveSettings: (settings) => this.appSettings.saveStartSettings(settings),
      resolveSrv: this.resolveSrv,
      joinServerFactory: this.joinServerFactory,
      capture: (record) => {
        this.sessionRender.observePacket(record);
        this.filterService.handleCapturedRecord(record);
      },
      decodeCustomPayload: (input) => this.codecs.decode(input),
      interceptPacket: (input) => this.scriptService.interceptPacket(input),
      gatePacket: (input) => this.interceptService.gate(input),
      filterLocalPlayPacket: (input) => this.sessionRender.filterClientPlayPacket(input),
      onSessionStarted: (session) => this.handleSessionStarted(session),
      onSessionEnded: () => this.handleSessionEnded(),
      onProxyError: (error) => this.handleProxyError(error),
      getActiveBot: () => this.bots.getActiveBot(),
      logger: this.logging.logger,
      emitProxyStateChanged: (proxy) => this.emit("proxyStateChanged", { proxy }),
    });
    this.scriptService = new ScriptService({
      dataDir: options.dataDir,
      now: this.now,
      host: {
        sendPacket: (request) => this.sendScriptPacket(request),
        getSession: () => this.proxyLifecycle.getActiveSession(),
        getProxyState: () => this.proxyLifecycle.getState(),
      },
      onChanged: (snapshot) => this.emit("scriptsChanged", { snapshot }),
      onLogs: (entries) => this.emit("scriptLogs", { entries }),
    });
    this.packetActions = new PacketActionsService({
      packetStore: this.packetStore,
      pruneEndedSession: () => this.captureTransfer.pruneEndedSession(),
      resetCapturePolicyState: () => this.filterService.resetCapturePolicyState(),
      resend: (state, direction, name, raw) =>
        this.proxyLifecycle.resend(state, direction, name, raw),
    });
    this.accountActions = new AccountActionsService({
      accountService: this.accountService,
      isListeningOrStarting: () => this.proxyLifecycle.isListeningOrStarting(),
      getSettings: () => this.appSettings.getSettings(),
      selectAccount: (accountId) => this.appSettings.selectAccount(accountId),
    });
    this.bots = new BotService({
      dataDir: options.dataDir,
      downloadsDir: options.downloadsDir,
      now: this.now,
      getAccounts: () => this.accountService.list(),
      getSelectedAccountId: () => this.appSettings.getSettings().selectedAccountId,
      getPreferredVersion: () => this.appSettings.getSettings().version,
      getProxyState: () => this.proxyLifecycle.getState(),
      isProxyListeningOrStarting: () => this.proxyLifecycle.isListeningOrStarting(),
      botFactory: options.botFactory,
      bedrockSamplesPath: options.botRenderAssetsPath ?? null,
      renderService: this.renderService,
      packetMonitor: this.packetMonitor,
      gatePacket: (input) => this.interceptService.gate(input),
      onSessionEnded: () => this.interceptService.sessionEnded(),
      onChanged: (snapshot) => this.emit("botsChanged", { snapshot }),
    });
    this.activeSession = new ActiveSessionService(
      this.bots,
      this.sessionRender,
      this.renderService,
      this.packetMonitor,
      this.guiDebug,
    );
    this.liveView = new LiveViewService({
      dataDir: options.dataDir,
      sessions: this.activeSession,
    });
    this.mcp = new McpService({
      backend: this,
      now: this.now,
      onUsageChanged: (usage) => this.emit("mcpUsageChanged", { usage }),
    });
    // Starting is synchronous when no previous listener exists; the promise
    // resolves right away and failures are reflected in mcpStatus.
    void this.mcp.applySettings(this.appSettings.getPreferences().mcp);
  }

  getBotService(): BotService {
    return this.bots;
  }

  getSessionRenderService(): SessionRenderService {
    return this.sessionRender;
  }

  getActiveSessionService(): ActiveSessionService {
    return this.activeSession;
  }

  getGuiDebugService(): GuiDebugService {
    return this.guiDebug;
  }

  getLiveViewState(): LiveViewState {
    return this.liveView.getState();
  }

  updateLiveViewSettings(input: unknown): ActionResult<{ settings: LiveViewSettings }> {
    return this.liveView.updateSettings(input);
  }

  renderLiveFrame(): Promise<LiveViewRenderResponse> {
    return this.liveView.renderFrame();
  }

  getBotsSnapshot(): BotServiceSnapshot {
    return this.bots.snapshot();
  }

  getSettings(): ConnectionSettings {
    return this.appSettings.getSettings();
  }

  getPreferences(): AppPreferences {
    return this.appSettings.getPreferences();
  }

  getLogStatus(): LogStatus {
    return this.logging.getStatus();
  }

  getMcpStatus(): McpStatus {
    return this.mcp.getStatus();
  }

  getMcpUsage(): McpUsageSnapshot {
    return this.mcp.getUsage();
  }

  getFilterFileSnapshot(): FilterFileSnapshot {
    return {
      ...this.filterService.snapshotFilterConfig(),
      recentSearches: this.filterService.getRecentSearches(),
    };
  }

  getCodecsCatalog(): CodecCatalogEntry[] {
    return this.codecs.catalog();
  }

  getDownloadsDir(): string {
    return this.options.downloadsDir;
  }

  /** Internal read-only access for MCP export/search tools; callers must not mutate. */
  getAllStoredPackets(): StoredPacket[] {
    this.packetStore.flush();
    return this.packetStore.listStored();
  }

  getPendingTransfers(): TransferRequest[] {
    return this.transferRequests.list();
  }

  getProxyState(): ProxyState {
    return this.proxyLifecycle.getState();
  }

  getAccounts(): Account[] {
    return this.accountService.list();
  }

  getPackets(): PacketSummary[] {
    return this.packetStore.getSummaries();
  }

  getBootstrap(): Bootstrap {
    this.packetStore.flush();
    const filterConfig = this.filterService.snapshotFilterConfig();
    return {
      catalog: this.catalog,
      accounts: this.getAccounts(),
      settings: this.getSettings(),
      preferences: this.getPreferences(),
      logStatus: this.getLogStatus(),
      mcpStatus: this.getMcpStatus(),
      mcpUsage: this.getMcpUsage(),
      bots: this.getBotsSnapshot(),
      proxy: this.getProxyState(),
      packets: this.getPackets(),
      captureGeneration: this.packetStore.currentGeneration,
      wikiUrl: WIKI_URL,
      filters: filterConfig.filters,
      recentSearches: this.filterService.getRecentSearches(),
      hiddenPacketTypes: filterConfig.hiddenPacketTypes,
      detailLevels: filterConfig.detailLevels,
      profiles: filterConfig.profiles,
      activeProfileId: filterConfig.activeProfileId,
      codecs: this.codecs.catalog(),
      scripts: this.scriptService.snapshot(),
      intercept: this.interceptService.snapshot(),
    };
  }

  updateSettings(input: unknown): ActionResult<{ settings: ConnectionSettings }> {
    return this.appSettings.updateSettings(input);
  }

  async updatePreferences(
    input: unknown,
  ): Promise<
    ActionResult<{ preferences: AppPreferences; logStatus: LogStatus; mcpStatus: McpStatus }>
  > {
    const result = this.appSettings.updatePreferences(input);
    if (!result.ok) return { ok: false, error: result.error };
    const { previous, preferences } = result.data;

    const appliedMcp = await this.mcp.applySettings(preferences.mcp);
    if (!appliedMcp.ok) {
      // Keep the saved preferences and the running listener consistent with
      // the last known-good configuration when the new MCP port cannot bind.
      try {
        this.appSettings.restorePreferences(previous);
      } catch {
        // Restoring is best-effort; the error below still explains the failure.
      }
      await this.mcp.applySettings(previous.mcp);
      return fail(
        "mcp_start_failed",
        "Could not start MCP server",
        appliedMcp.message,
        "Choose a different MCP port in Settings or close the app using that port.",
      );
    }

    await this.logging.applyLogSettings(previous.logging, preferences.logging);

    if (previous.transferRedirects !== preferences.transferRedirects) {
      if (preferences.transferRedirects === "allow") {
        this.transferRequests.settleAll("allow", "allow");
      } else if (preferences.transferRedirects === "deny") {
        this.transferRequests.settleAll("deny", "deny");
      }
    }

    return ok({
      preferences,
      logStatus: this.logging.getStatus(),
      mcpStatus: this.mcp.getStatus(),
    });
  }

  async flushLogs(): Promise<void> {
    await this.logging.flush();
  }

  private handleProxyError(error: AppError): void {
    this.logging.logErrorEvent(error.code, error.title, error.message, error.context);
    this.emit("errorOccurred", { error });
  }

  private handleSessionStarted(session: SessionStartInfo): void {
    const startedAt = this.now();
    this.sessionRender.sessionStarted(session);
    this.captureTransfer.sessionStarted(session, startedAt);
    this.logging.logSessionStarted(session, startedAt);
    this.scriptService.sessionStarted({
      version: session.version,
      targetHost: session.targetHost,
      targetPort: session.targetPort,
      timestamp: startedAt,
    });
  }

  private sendScriptPacket(request: ScriptSendPacketRequest): ScriptSendPacketResult {
    return this.proxyLifecycle.sendFromScript(
      request.direction,
      request.state ?? undefined,
      request.name,
      request.data,
      request.unsafe,
    );
  }

  async startListening(input: unknown): Promise<ActionResult<{ proxy: ProxyState }>> {
    return this.proxyLifecycle.startListening(input);
  }

  async stopListening(): Promise<ActionResult<{ proxy: ProxyState }>> {
    return this.proxyLifecycle.stopListening();
  }

  /* ------------------------------------------------------------------ */
  /* Server transfer redirects (1.20.5+)                                 */

  /* ------------------------------------------------------------------ */

  respondTransfer(
    requestId: unknown,
    decision: unknown,
  ): ActionResult<{ decision: TransferDecision; preferences: AppPreferences }> {
    if (typeof requestId !== "string" || !requestId) {
      return fail(
        "invalid_transfer",
        "Invalid transfer response",
        "The transfer response is malformed.",
      );
    }
    if (decision !== "allow" && decision !== "always_allow" && decision !== "deny") {
      return fail(
        "invalid_transfer",
        "Invalid transfer response",
        "Choose allow, always allow, or block.",
      );
    }
    if (!this.transferRequests.has(requestId)) {
      return fail(
        "transfer_request_expired",
        "Transfer request expired",
        "The server's transfer request is no longer waiting for an answer.",
      );
    }

    if (decision === "always_allow") {
      const saved = this.appSettings.saveTransferRedirectPreference("allow");
      if (!saved.ok) return { ok: false, error: saved.error };
    }

    this.transferRequests.settle(requestId, decision === "deny" ? "deny" : "allow", decision);
    if (decision === "always_allow") {
      this.transferRequests.settleAll("allow", "always_allow");
    }
    return ok({ decision, preferences: this.getPreferences() });
  }

  private handleSessionEnded(): void {
    const endedAt = this.now();
    this.sessionRender.sessionEnded();
    this.captureTransfer.sessionEnded(endedAt);
    this.logging.logSessionEnded(endedAt);
    this.transferRequests.cancelAll();
    this.interceptService.sessionEnded();
    this.scriptService.sessionEnded();
  }

  addOfflineAccount(username: unknown) {
    return this.accountActions.addOfflineAccount(username);
  }

  async startMicrosoftSignIn() {
    return this.accountActions.startMicrosoftSignIn();
  }

  microsoftAuthSave(flowId: unknown) {
    return this.accountActions.microsoftAuthSave(flowId);
  }

  async microsoftAuthCancel(flowId: unknown) {
    return this.accountActions.microsoftAuthCancel(flowId);
  }

  async deleteAccount(id: unknown) {
    return this.accountActions.deleteAccount(id);
  }

  getPacketDetail(id: unknown) {
    return this.packetInspection.getPacketDetail(id);
  }

  getPacketPreviews(ids: unknown) {
    return this.packetInspection.getPacketPreviews(ids);
  }

  getPacketFullJson(id: unknown) {
    return this.packetInspection.getPacketFullJson(id);
  }

  getPacketFullHex(id: unknown) {
    return this.packetInspection.getPacketFullHex(id);
  }

  getPacketFieldMap(id: unknown) {
    return this.packetInspection.getPacketFieldMap(id);
  }

  getPacketWikiTarget(id: unknown) {
    return this.packetInspection.getPacketWikiTarget(id);
  }

  deletePacket(id: unknown): ActionResult<{ deleted: boolean }> {
    return this.packetActions.deletePacket(id);
  }

  clearPackets(): ActionResult<{ cleared: number }> {
    return this.packetActions.clearPackets();
  }

  async savePacket(
    id: unknown,
    directoryInput?: unknown,
  ): Promise<ActionResult<{ path: string; filename: string; directory: string }>> {
    return this.captureTransfer.savePacket(id, directoryInput);
  }

  async exportCapture(input: unknown): Promise<ActionResult<CaptureExportResult>> {
    return this.captureTransfer.exportCapture(input);
  }

  async writeExportFile(input: unknown): Promise<ActionResult<ExportTextFileResult>> {
    return this.captureTransfer.writeExportFile(input);
  }

  async importCapture(input: unknown): Promise<ActionResult<CaptureImportResult>> {
    return this.captureTransfer.importCapture(input);
  }

  resendPacket(id: unknown): ActionResult<{ resent: true }> {
    return this.packetActions.resendPacket(id);
  }

  /* ------------------------------------------------------------------ */
  /* Search (metadata + payload content)                                  */

  /* ------------------------------------------------------------------ */

  searchPackets(query: unknown) {
    return this.packetInspection.searchPackets(query);
  }

  getPacketMatches(id: unknown, query: unknown) {
    return this.packetInspection.getPacketMatches(id, query);
  }

  /* ------------------------------------------------------------------ */
  /* Custom payload codecs (declarative, sandboxed)                       */

  /* ------------------------------------------------------------------ */

  importCodecs(
    manifest: unknown,
    mode: unknown,
  ): ActionResult<{ codecs: CodecCatalogEntry[]; imported: number; skipped: string[] }> {
    return this.codecs.importCodecs(manifest, mode);
  }

  saveCodec(
    input: unknown,
    originalId: unknown = null,
  ): ActionResult<{ codecs: CodecCatalogEntry[]; codec: CodecCatalogEntry }> {
    return this.codecs.saveCodec(input, originalId);
  }

  deleteCodec(id: unknown): ActionResult<{ codecs: CodecCatalogEntry[] }> {
    return this.codecs.deleteCodec(id);
  }

  setCodecEnabled(id: unknown, enabled: unknown): ActionResult<{ codecs: CodecCatalogEntry[] }> {
    return this.codecs.setCodecEnabled(id, enabled);
  }

  /* ------------------------------------------------------------------ */
  /* Event-driven JavaScript scripts                                      */

  /* ------------------------------------------------------------------ */

  getScriptsSnapshot(): ScriptsSnapshot {
    return this.scriptService.snapshot();
  }

  saveScript(input: unknown, originalId: unknown = null) {
    return this.scriptService.saveScript(input, originalId);
  }

  deleteScript(id: unknown) {
    return this.scriptService.deleteScript(id);
  }

  setScriptEnabled(id: unknown, enabled: unknown) {
    return this.scriptService.setScriptEnabled(id, enabled);
  }

  clearScriptLogs(scriptId?: unknown) {
    return this.scriptService.clearLogs(scriptId);
  }

  /* ------------------------------------------------------------------ */
  /* Interactive packet interception                                      */

  /* ------------------------------------------------------------------ */

  getInterceptSnapshot(): InterceptSnapshot {
    return this.interceptService.snapshot();
  }

  setInterceptEnabled(enabled: unknown) {
    return this.interceptService.setEnabled(enabled);
  }

  saveInterceptRule(input: unknown, originalId: unknown = null) {
    return this.interceptService.saveRule(input, originalId);
  }

  deleteInterceptRule(id: unknown) {
    return this.interceptService.deleteRule(id);
  }

  setInterceptRuleEnabled(id: unknown, enabled: unknown) {
    return this.interceptService.setRuleEnabled(id, enabled);
  }

  getInterceptPacket(id: unknown) {
    return this.interceptService.getPausedPacket(id);
  }

  forwardInterceptPacket(id: unknown, dataJson?: unknown, unsafe?: unknown) {
    return this.interceptService.forwardPacket(id, dataJson, unsafe === true);
  }

  dropInterceptPacket(id: unknown) {
    return this.interceptService.dropPacket(id);
  }

  /* ------------------------------------------------------------------ */
  /* Saved filters, profiles, hidden types, detail levels, alerts         */

  /* ------------------------------------------------------------------ */

  createFilter(input: unknown) {
    return this.filterService.createFilter(input);
  }

  updateFilter(id: unknown, input: unknown) {
    return this.filterService.updateFilter(id, input);
  }

  deleteFilter(id: unknown) {
    return this.filterService.deleteFilter(id);
  }

  setFilterEnabled(id: unknown, enabled: unknown) {
    return this.filterService.setFilterEnabled(id, enabled);
  }

  importFilters(rules: unknown, mode: unknown) {
    return this.filterService.importFilters(rules, mode);
  }

  saveRecentSearches(recents: unknown) {
    return this.filterService.saveRecentSearches(recents);
  }

  getPacketTypes(version: unknown) {
    return this.filterService.getPacketTypes(version);
  }

  setHiddenPacketTypes(version: unknown, entries: unknown) {
    return this.filterService.setHiddenPacketTypes(version, entries);
  }

  applyHiddenPreset(version: unknown, preset: unknown) {
    return this.filterService.applyHiddenPreset(version, preset);
  }

  clearHiddenPacketTypes(versions?: unknown) {
    return this.filterService.clearHiddenPacketTypes(versions);
  }

  setCaptureDetailLevels(detailLevels: unknown) {
    return this.filterService.setCaptureDetailLevels(detailLevels);
  }

  createFilterProfile(profile: unknown) {
    return this.filterService.createFilterProfile(profile);
  }

  duplicateFilterProfile(id: unknown) {
    return this.filterService.duplicateFilterProfile(id);
  }

  updateFilterProfile(id: unknown, input: unknown) {
    return this.filterService.updateFilterProfile(id, input);
  }

  deleteFilterProfile(id: unknown) {
    return this.filterService.deleteFilterProfile(id);
  }

  activateFilterProfile(id: unknown) {
    return this.filterService.activateFilterProfile(id);
  }

  overwriteFilterProfile(id: unknown) {
    return this.filterService.overwriteFilterProfile(id);
  }

  evaluateFilters() {
    return this.filterService.evaluateFilters();
  }

  async dispose(): Promise<void> {
    this.liveView.dispose();
    this.interceptService.dispose();
    this.scriptService.dispose();
    this.filterService.dispose();
    await this.mcp.dispose();
    await this.bots.dispose();
    this.sessionRender.dispose();
    this.guiDebug.dispose();
    this.packetMonitor.dispose();
    await this.stopListening();
    this.transferRequests.cancelAll();
    this.packetStore.dispose();
    await this.logging.close();
  }

  private onMicrosoftAuthUpdate(update: MicrosoftAuthUpdate): void {
    this.emit("microsoftAuthUpdated", update);
  }

  private onPacketStoreEvent(event: PacketStoreEvent): void {
    if (this.suppressPacketStoreEvents) return;
    if (event.type === "added") {
      this.emit("packetsAdded", {
        generation: event.generation,
        packets: event.packets,
      });
      return;
    }
    this.emit("packetsRemoved", {
      generation: event.generation,
      ids: event.ids,
      reason: event.reason,
    });
  }

  private emit<K extends keyof BunMessages>(type: K, payload: BunMessages[K]): void {
    this.options.emit({ type, payload } as OutboundMessage);
  }
}
