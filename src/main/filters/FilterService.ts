import { isDeepStrictEqual } from "node:util";
import type {
  ActionResult,
  CaptureDetailLevel,
  CaptureDetailLevels,
  FilterConfigSnapshot,
  FilterEvaluation,
  FilterFileSnapshot,
  FilterMatchResult,
  FilterProfile,
  FilterRule,
  HiddenPacketTypes,
  PacketSummary,
} from "@shared/contracts/models";
import type { BunMessages } from "@shared/contracts/rpc";
import { buildQueryEvalPlan, evaluateSummaryQuery, parseSearchQuery } from "@shared/search";
import { fail, ok } from "@/main/actionResult";
import type { PacketStore } from "@/main/capture/PacketStore";
import { searchPacketList } from "@/main/capture/search/searchEngine";
import { CaptureDetailLevelsController } from "@/main/filters/controllers/CaptureDetailLevelsController";
import { FilterProfileController } from "@/main/filters/controllers/FilterProfileController";
import { FilterRulesController } from "@/main/filters/controllers/FilterRulesController";
import { HiddenPacketTypesController } from "@/main/filters/controllers/HiddenPacketTypesController";
import type { CaptureRecordInput } from "@/main/proxy/ProxySession";
import { FilterStore } from "@/main/storage/AppStorage";
import { type CompiledFilterRule, FilterCaptureRuntime } from "./FilterCaptureRuntime";
import { FilterConfigWatcher } from "./FilterConfigWatcher";
import type { ConfigWriteFailure, FilterConfigPatch } from "./filterServiceTypes";

type FilterMessageType =
  "filterConfigReloaded" | "filterConfigReloadError" | "filterAlerts" | "filterIgnored";

export interface FilterServiceOptions {
  dataDir: string;
  allowedVersions: readonly string[];
  packetStore: PacketStore;
  now: () => number;
  emit: <K extends FilterMessageType>(type: K, payload: BunMessages[K]) => void;
  /** Best-effort native desktop notification sink for desktop alert rules. */
  notifyDesktop?: (notification: { title: string; body: string }) => void;
  /** Called after a captured packet is stored so the caller can write opt-in logs. */
  onPacketStored?: (
    record: CaptureRecordInput,
    summary: PacketSummary,
    detailLevel: CaptureDetailLevel,
  ) => void;
  /** Poll interval for external filters.json edits; 0 disables hot reload. */
  configWatchIntervalMs?: number;
}

/**
 * Owns saved filters, named profiles, hidden packet types, capture detail
 * levels, hot reload of filters.json, and capture-time exclusions/alerts.
 */
export class FilterService {
  private readonly filterStore: FilterStore;
  private readonly packetStore: PacketStore;
  private readonly now: () => number;
  private readonly options: FilterServiceOptions;
  private readonly configWatcher: FilterConfigWatcher;
  private readonly captureRuntime: FilterCaptureRuntime;
  private readonly profileController: FilterProfileController;
  private readonly hiddenTypesController: HiddenPacketTypesController;
  private readonly detailLevelsController: CaptureDetailLevelsController;
  private readonly rulesController: FilterRulesController;

  private filters: FilterRule[];
  private recents: string[];
  private hiddenPacketTypes: HiddenPacketTypes;
  private detailLevels: CaptureDetailLevels;
  private profiles: FilterProfile[];
  private activeProfileId: string | null;
  private compiledRules = new Map<string, CompiledFilterRule>();
  private captureIgnoreRules: CompiledFilterRule[] = [];
  private alertRules: CompiledFilterRule[] = [];

  constructor(options: FilterServiceOptions) {
    this.options = options;
    this.packetStore = options.packetStore;
    this.now = options.now;
    this.filterStore = new FilterStore(options.dataDir, options.allowedVersions);
    const filterFile = this.filterStore.load();
    this.filters = filterFile.filters;
    this.recents = filterFile.recentSearches;
    this.hiddenPacketTypes = filterFile.hiddenPacketTypes;
    this.detailLevels = filterFile.detailLevels;
    this.profiles = filterFile.profiles;
    this.activeProfileId = filterFile.activeProfileId;
    this.configWatcher = new FilterConfigWatcher({
      readRawText: () => this.filterStore.readRawText(),
      allowedVersions: options.allowedVersions,
      intervalMs: options.configWatchIntervalMs ?? 1000,
      onReload: (next) => this.applyFilterFileReload(next),
      onReloadError: (message) => {
        this.emit("filterConfigReloadError", { message, timestamp: this.now() });
      },
    });
    this.captureRuntime = new FilterCaptureRuntime({
      now: this.now,
      getDetailLevels: () => this.detailLevels,
      getIgnoreRules: () => this.captureIgnoreRules,
      getAlertRules: () => this.alertRules,
      findRule: (id) => this.filters.find((rule) => rule.id === id),
      storePacket: (record, metadataOnly) => this.packetStore.add(record, { metadataOnly }),
      onPacketStored: this.options.onPacketStored,
      notifyDesktop: this.options.notifyDesktop,
      emitAlerts: (alerts) => this.emit("filterAlerts", { alerts }),
      emitIgnored: (counters) => this.emit("filterIgnored", counters),
    });
    this.rulesController = new FilterRulesController({
      getFilters: () => this.filters,
      now: this.now,
      commit: (patch, failure) => this.commitFilterConfig(patch, failure),
      writeRecentSearches: (recents) => {
        this.recents = this.filterStore.saveRecentSearches(recents);
        this.configWatcher.syncBaseline();
        return this.recents;
      },
      getRecentSearches: () => this.recents,
    });
    this.hiddenTypesController = new HiddenPacketTypesController({
      getHiddenPacketTypes: () => this.hiddenPacketTypes,
      commit: (patch, failure) => this.commitFilterConfig(patch, failure),
    });
    this.detailLevelsController = new CaptureDetailLevelsController({
      commit: (patch, failure) => this.commitFilterConfig(patch, failure),
    });
    this.profileController = new FilterProfileController({
      getProfiles: () => this.profiles,
      getActiveProfileId: () => this.activeProfileId,
      getActiveConfig: () => ({
        filters: this.filters,
        hiddenPacketTypes: this.hiddenPacketTypes,
        detailLevels: this.detailLevels,
      }),
      now: this.now,
      commit: (patch, failure) => this.commitFilterConfig(patch, failure),
    });
    this.recompileRules();
    this.configWatcher.start();
  }

  getRecentSearches(): string[] {
    return [...this.recents];
  }

  private emit<K extends FilterMessageType>(type: K, payload: BunMessages[K]): void {
    this.options.emit(type, payload);
  }

  dispose(): void {
    this.captureRuntime.dispose();
    this.configWatcher.stop();
  }

  resetCapturePolicyState(): void {
    this.captureRuntime.resetCapturePolicyState();
  }

  /* ------------------------------------------------------------------ */
  /* Saved filters, highlights, alerts, capture exclusions, recents       */

  /* ------------------------------------------------------------------ */

  snapshotFilters(): FilterRule[] {
    return structuredClone(this.filters);
  }

  private recompileRules(): void {
    const compiled = new Map<string, CompiledFilterRule>();
    for (const rule of this.filters) {
      const parsed = parseSearchQuery(rule.query);
      const plan = buildQueryEvalPlan(parsed);
      compiled.set(rule.id, { rule, parsed, plan, metadataOnly: !parsed.requiresContent });
    }
    this.compiledRules = compiled;
    const all = [...compiled.values()];
    this.captureIgnoreRules = all.filter(
      (entry) =>
        entry.rule.enabled && entry.rule.actions.capture === "ignore" && entry.metadataOnly,
    );
    this.alertRules = all.filter(
      (entry) => entry.rule.enabled && entry.rule.actions.alert !== "off",
    );
    this.captureRuntime.prune(
      new Set(this.alertRules.map((entry) => entry.rule.id)),
      new Set(this.filters.map((rule) => rule.id)),
    );
  }

  snapshotFilterConfig(): FilterConfigSnapshot {
    return {
      filters: this.snapshotFilters(),
      hiddenPacketTypes: this.snapshotHiddenPacketTypes(),
      detailLevels: structuredClone(this.detailLevels),
      profiles: structuredClone(this.profiles),
      activeProfileId: this.activeProfileId,
    };
  }

  private commitFilterConfig(
    patch: FilterConfigPatch,
    failure: ConfigWriteFailure,
  ): ActionResult<FilterConfigSnapshot> {
    const nextProfiles = structuredClone(patch.profiles ?? this.profiles);
    const requestedActive =
      patch.activeProfileId !== undefined ? patch.activeProfileId : this.activeProfileId;
    const activeProfileId =
      requestedActive && nextProfiles.some((profile) => profile.id === requestedActive)
        ? requestedActive
        : null;
    let next: FilterConfigSnapshot = {
      filters: structuredClone(patch.filters ?? this.filters),
      hiddenPacketTypes: structuredClone(patch.hiddenPacketTypes ?? this.hiddenPacketTypes),
      detailLevels: structuredClone(patch.detailLevels ?? this.detailLevels),
      profiles: nextProfiles,
      activeProfileId,
    };

    if (patch.syncActiveProfile !== false && activeProfileId) {
      const now = this.now();
      next = {
        ...next,
        profiles: next.profiles.map((profile) =>
          profile.id === activeProfileId
            ? {
                ...profile,
                filters: structuredClone(next.filters),
                hiddenPacketTypes: structuredClone(next.hiddenPacketTypes),
                detailLevels: structuredClone(next.detailLevels),
                updatedAt: now,
              }
            : profile,
        ),
      };
    }

    let saved: FilterConfigSnapshot;
    try {
      saved = this.filterStore.saveConfig(next);
      this.configWatcher.syncBaseline();
    } catch (error) {
      return fail(
        failure.code,
        failure.title,
        failure.message,
        failure.hint,
        error instanceof Error ? error.message : String(error),
      );
    }
    this.filters = saved.filters;
    this.hiddenPacketTypes = saved.hiddenPacketTypes;
    this.detailLevels = saved.detailLevels;
    this.profiles = saved.profiles;
    this.activeProfileId = saved.activeProfileId;
    this.recompileRules();
    return ok(this.snapshotFilterConfig());
  }

  createFilter(input: unknown) {
    return this.rulesController.createFilter(input);
  }

  updateFilter(id: unknown, input: unknown) {
    return this.rulesController.updateFilter(id, input);
  }

  deleteFilter(id: unknown) {
    return this.rulesController.deleteFilter(id);
  }

  setFilterEnabled(id: unknown, enabled: unknown) {
    return this.rulesController.setFilterEnabled(id, enabled);
  }

  importFilters(rules: unknown, mode: unknown) {
    return this.rulesController.importFilters(rules, mode);
  }

  saveRecentSearches(recents: unknown) {
    return this.rulesController.saveRecentSearches(recents);
  }

  setCaptureDetailLevels(detailLevels: unknown) {
    return this.detailLevelsController.setCaptureDetailLevels(detailLevels);
  }

  /* ------------------------------------------------------------------ */
  /* View-only hidden packet types (per-version, persisted in filters.json) */

  /* ------------------------------------------------------------------ */

  snapshotHiddenPacketTypes(): HiddenPacketTypes {
    return structuredClone(this.hiddenPacketTypes);
  }

  getPacketTypes(version: unknown) {
    return this.hiddenTypesController.getPacketTypes(version);
  }

  setHiddenPacketTypes(version: unknown, entries: unknown) {
    return this.hiddenTypesController.setHiddenPacketTypes(version, entries);
  }

  applyHiddenPreset(version: unknown, preset: unknown) {
    return this.hiddenTypesController.applyHiddenPreset(version, preset);
  }

  clearHiddenPacketTypes(versions?: unknown) {
    return this.hiddenTypesController.clearHiddenPacketTypes(versions);
  }

  /* ------------------------------------------------------------------ */
  /* Named filter profiles (rules + hidden types + detail levels)         */

  /* ------------------------------------------------------------------ */

  createFilterProfile(profile: unknown) {
    return this.profileController.createFilterProfile(profile);
  }

  duplicateFilterProfile(id: unknown) {
    return this.profileController.duplicateFilterProfile(id);
  }

  updateFilterProfile(id: unknown, input: unknown) {
    return this.profileController.updateFilterProfile(id, input);
  }

  deleteFilterProfile(id: unknown) {
    return this.profileController.deleteFilterProfile(id);
  }

  activateFilterProfile(id: unknown) {
    return this.profileController.activateFilterProfile(id);
  }

  overwriteFilterProfile(id: unknown) {
    return this.profileController.overwriteFilterProfile(id);
  }

  /* ------------------------------------------------------------------ */
  /* External filters.json hot reload                                     */

  /* ------------------------------------------------------------------ */

  private applyFilterFileReload(next: FilterFileSnapshot): void {
    const current: FilterFileSnapshot = {
      filters: this.filters,
      recentSearches: this.recents,
      hiddenPacketTypes: this.hiddenPacketTypes,
      detailLevels: this.detailLevels,
      profiles: this.profiles,
      activeProfileId: this.activeProfileId,
    };
    if (isDeepStrictEqual(current, next)) return;
    this.filters = next.filters;
    this.recents = next.recentSearches;
    this.hiddenPacketTypes = next.hiddenPacketTypes;
    this.detailLevels = next.detailLevels;
    this.profiles = next.profiles;
    this.activeProfileId = next.activeProfileId;
    this.recompileRules();
    this.emit("filterConfigReloaded", {
      filters: this.snapshotFilters(),
      recentSearches: [...this.recents],
      hiddenPacketTypes: this.snapshotHiddenPacketTypes(),
      detailLevels: structuredClone(this.detailLevels),
      profiles: structuredClone(this.profiles),
      activeProfileId: this.activeProfileId,
      reloadedAt: this.now(),
    });
  }

  /** Evaluate every saved rule (enabled or not) against the current capture. */
  evaluateFilters(): ActionResult<FilterEvaluation> {
    this.packetStore.flush();
    const stored = this.packetStore.listStored();
    const results: FilterMatchResult[] = [];
    for (const entry of this.compiledRules.values()) {
      const matchedIds: number[] = [];
      let contentMatches = 0;
      if (entry.metadataOnly) {
        for (const packet of stored) {
          if (evaluateSummaryQuery(entry.parsed, packet)) matchedIds.push(packet.id);
        }
      } else {
        for (const match of searchPacketList(stored, entry.plan)) {
          matchedIds.push(match.id);
          contentMatches += match.counts.strings + match.counts.json + match.counts.hex;
        }
      }
      results.push({ id: entry.rule.id, packetIds: matchedIds, contentMatches });
    }
    return ok({
      results,
      ...this.captureRuntime.counters,
    });
  }

  handleCapturedRecord(record: CaptureRecordInput): void {
    this.captureRuntime.handleCapturedRecord(record);
  }
}
