import { filterExportBaseName, filtersExportBaseName } from "@shared/contracts/exports";
import type { FilterRule, FilterRuleInput } from "@shared/contracts/models";
import { FILTERS_EXPORT_FORMAT } from "@shared/filters/filters";
import { Settings2, SlidersHorizontal } from "lucide-react";
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  FilterEditor,
  type FilterEditorHandle,
} from "@/renderer/features/filters/editor/FilterEditor";
import type {
  FilterDraftPrefill,
  OpenNewMode,
} from "@/renderer/features/filters/editor/filterDraft";
import { uniqueCopyName } from "@/renderer/features/filters/editor/filterDraft";
import { HiddenPacketTypesCard } from "@/renderer/features/filters/hidden/HiddenPacketTypesCard";
import { FilterProfilesModal } from "@/renderer/features/filters/profiles/FilterProfilesCard";
import { ExportLocationDialog } from "@/renderer/features/transfer/ExportLocationDialog";
import { buildFiltersExport, type FilterTemplate } from "@/renderer/lib/filters/filtersUi";
import { useTextExport } from "@/renderer/lib/hooks/useTextExport";
import { copyToClipboard } from "@/renderer/lib/platform/clipboard";
import { formatCount } from "@/renderer/lib/text/format";
import { cn } from "@/renderer/lib/ui/cn";
import { useAppStore } from "@/renderer/store/appStore";
import { CaptureDetailLevelsCard } from "./CaptureDetailLevelsCard";
import { FiltersOverview } from "./FiltersOverview";
import { QueryReferenceModal, RecentSearchesCard, TemplatesSection } from "./FiltersSections";
import {
  buildFiltersSummaryLine,
  buildRuleStats,
  hasActiveExclusionRule,
} from "./filtersViewModel";
import { ImportFiltersModal, type ImportSummary } from "./ImportFiltersModal";
import { SavedFiltersSection } from "./SavedFiltersSection";

type FiltersTab = "basic" | "advanced";

const TABS: readonly { id: FiltersTab; label: string; icon: typeof SlidersHorizontal }[] = [
  { id: "basic", label: "Basic", icon: SlidersHorizontal },
  { id: "advanced", label: "Advanced", icon: Settings2 },
];

const TAB_BASE =
  "inline-flex h-7 items-center gap-1.5 rounded-md px-3 text-[12px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-cheese/50";

/**
 * Filters page: a Basic tab for saved filters, editor, templates, and recent
 * searches, and an Advanced tab for hidden packet types and capture detail
 * levels. Profiles and the query reference open in dedicated modals.
 */
export function FiltersView() {
  const filters = useAppStore((state) => state.filters);
  const profiles = useAppStore((state) => state.profiles);
  const activeProfileId = useAppStore((state) => state.activeProfileId);
  const recentSearches = useAppStore((state) => state.recentSearches);
  const filterEvaluation = useAppStore((state) => state.filterEvaluation);
  const packets = useAppStore((state) => state.packets);
  const filterDraftSeed = useAppStore((state) => state.filterDraftSeed);
  const evaluateFilters = useAppStore((state) => state.evaluateFilters);
  const saveFilter = useAppStore((state) => state.saveFilter);
  const deleteFilter = useAppStore((state) => state.deleteFilter);
  const setFilterEnabled = useAppStore((state) => state.setFilterEnabled);
  const consumeFilterDraftSeed = useAppStore((state) => state.consumeFilterDraftSeed);
  const openInMonitor = useAppStore((state) => state.openInMonitor);
  const pushToast = useAppStore((state) => state.pushToast);
  const clearRecentSearches = useAppStore((state) => state.clearRecentSearches);
  const { exportTarget, setExportTarget, handleExportConfirm } = useTextExport();

  const editorRef = useRef<FilterEditorHandle | null>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [tab, setTab] = useState<FiltersTab>("basic");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [profilesOpen, setProfilesOpen] = useState(false);
  const [queryRefOpen, setQueryRefOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importReport, setImportReport] = useState<string[] | null>(null);
  const [pendingToggleIds, setPendingToggleIds] = useState<ReadonlySet<string>>(new Set());
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Refresh live match counts whenever the page opens.
  useEffect(() => {
    void evaluateFilters();
  }, [evaluateFilters]);

  // Monitor's "Save as filter" hands over a query once; open it in Basic as a new draft.
  useEffect(() => {
    if (!filterDraftSeed) return;
    const pendingQuery = filterDraftSeed.query;
    setTab("basic");
    consumeFilterDraftSeed();
    window.requestAnimationFrame(() => {
      editorRef.current?.openNew({ query: pendingQuery }, { mode: "query" });
    });
  }, [filterDraftSeed, consumeFilterDraftSeed]);

  const enabledCount = useMemo(() => filters.filter((rule) => rule.enabled).length, [filters]);
  const activeProfileName =
    profiles.find((profile) => profile.id === activeProfileId)?.name ?? null;

  const ruleStats = useMemo(
    () => buildRuleStats(filterEvaluation, packets),
    [filterEvaluation, packets],
  );

  const hasExclusionRule = hasActiveExclusionRule(filters);
  const showExclusionNote = filterEvaluation.ignoredPackets > 0 || hasExclusionRule;

  const statsLine = buildFiltersSummaryLine({
    filters,
    profiles,
    enabledCount,
    evaluation: filterEvaluation,
    showExclusionNote,
  });

  const openNewDraft = (prefill?: FilterDraftPrefill, options?: { mode?: OpenNewMode }): void => {
    setTab("basic");
    window.requestAnimationFrame(() => {
      editorRef.current?.openNew(prefill, options);
    });
  };

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number): void => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const delta = event.key === "ArrowLeft" ? -1 : 1;
    const nextIndex = (index + delta + TABS.length) % TABS.length;
    const next = TABS[nextIndex];
    if (!next) return;
    setTab(next.id);
    tabRefs.current[nextIndex]?.focus();
  };

  /* ---------------------------------------------------------------- */
  /* Saved filter actions                                              */
  /* ---------------------------------------------------------------- */

  const handleCopyAll = async () => {
    if (filters.length === 0) return;
    const copied = await copyToClipboard(buildFiltersExport(filters));
    if (copied) {
      pushToast({
        kind: "success",
        title: "Filters copied as JSON",
        description: `${filters.length} ${filters.length === 1 ? "rule" : "rules"} · ${FILTERS_EXPORT_FORMAT}`,
      });
      return;
    }
    pushToast({
      kind: "error",
      title: "Couldn't copy filters",
      description: "Cheese couldn't write to the clipboard. Try again.",
    });
  };

  const handleExportAll = () => {
    if (filters.length === 0) return;
    const baseName = filtersExportBaseName();
    setExportTarget({
      title: "Save filters",
      description: `Export all ${formatCount(filters.length)} saved ${filters.length === 1 ? "filter" : "filters"} as a ${FILTERS_EXPORT_FORMAT} JSON file.`,
      filename: `${baseName}.json`,
      baseName,
      extension: "json",
      content: buildFiltersExport(filters),
      successTitle: `Exported ${formatCount(filters.length)} ${filters.length === 1 ? "filter" : "filters"}`,
      successDetail: FILTERS_EXPORT_FORMAT,
      confirmLabel: "Export here",
    });
  };

  const handleExportOne = (rule: FilterRule) => {
    const baseName = filterExportBaseName(rule.name);
    setExportTarget({
      title: "Save filter",
      description: `Export "${rule.name}" as a ${FILTERS_EXPORT_FORMAT} JSON file you can import on another setup.`,
      filename: `${baseName}.json`,
      baseName,
      extension: "json",
      content: buildFiltersExport([rule]),
      successTitle: "Filter exported",
      successDetail: rule.name,
      confirmLabel: "Export here",
    });
  };

  const handleToggle = async (rule: FilterRule, enabled: boolean) => {
    setPendingToggleIds((prev) => new Set(prev).add(rule.id));
    await setFilterEnabled(rule.id, enabled);
    setPendingToggleIds((prev) => {
      const next = new Set(prev);
      next.delete(rule.id);
      return next;
    });
  };

  const handleDuplicate = async (rule: FilterRule) => {
    const copy: FilterRuleInput = {
      name: uniqueCopyName(rule.name, filters),
      description: rule.description,
      query: rule.query,
      color: rule.color,
      enabled: false,
      actions: { ...rule.actions },
    };
    const result = await saveFilter(null, copy);
    if (result.ok) {
      pushToast({
        kind: "success",
        title: "Filter duplicated",
        description: result.data.filter.name,
      });
      return;
    }
    pushToast({
      kind: "error",
      title: "Couldn't duplicate filter",
      description: result.error.message,
    });
  };

  const handleDelete = async (rule: FilterRule) => {
    if (deletingId !== null) return;
    setDeletingId(rule.id);
    const result = await deleteFilter(rule.id);
    setDeletingId(null);
    if (result.ok) {
      pushToast({ kind: "success", title: "Filter deleted", description: rule.name });
      return;
    }
    pushToast({
      kind: "error",
      title: "Couldn't delete filter",
      description: result.error.message,
    });
  };

  /* ---------------------------------------------------------------- */
  /* Query + template actions                                          */
  /* ---------------------------------------------------------------- */

  const applyQuery = (query: string) => {
    openInMonitor({ filters: { direction: "all", query }, packetId: null });
  };

  const handleUseTemplate = (template: FilterTemplate) => {
    openNewDraft({
      name: template.name,
      description: template.description,
      query: template.query,
      color: template.color,
    });
  };

  const handleSaveRecentAsFilter = (query: string) => {
    openNewDraft({ query }, { mode: "query" });
  };

  const handleClearRecent = () => {
    clearRecentSearches();
    pushToast({ kind: "success", title: "Recent searches cleared" });
  };

  const handleCopyQuery = async (query: string) => {
    const copied = await copyToClipboard(query);
    if (copied) {
      pushToast({ kind: "success", title: "Query copied", description: query });
      return;
    }
    pushToast({
      kind: "error",
      title: "Couldn't copy query",
      description: "Cheese couldn't write to the clipboard. Try again.",
    });
  };

  const handleImported = (summary: ImportSummary) => {
    setImportOpen(false);
    setImportReport(summary.skipped.length > 0 ? summary.skipped : null);
    pushToast({
      kind: "success",
      title: `Imported ${formatCount(summary.imported)} ${summary.imported === 1 ? "filter" : "filters"}`,
      description: summary.skipped.length > 0 ? `${summary.skipped.length} skipped` : undefined,
    });
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-[1520px] flex-col gap-3 p-3">
        <FiltersOverview
          statsLine={statsLine}
          activeProfileName={activeProfileName}
          filterEvaluation={filterEvaluation}
          showExclusionNote={showExclusionNote}
          importReport={importReport}
          onNew={() => openNewDraft()}
          onOpenProfiles={() => setProfilesOpen(true)}
          onOpenQueryReference={() => setQueryRefOpen(true)}
          onDismissImportReport={() => setImportReport(null)}
        />

        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div
            role="tablist"
            aria-label="Filters sections"
            className="inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-line/80 bg-ink/40 p-0.5"
          >
            {TABS.map((entry, index) => {
              const active = tab === entry.id;
              const Icon = entry.icon;
              return (
                <button
                  key={entry.id}
                  ref={(element) => {
                    tabRefs.current[index] = element;
                  }}
                  type="button"
                  role="tab"
                  id={`filters-tab-${entry.id}`}
                  aria-selected={active}
                  aria-controls={`filters-panel-${entry.id}`}
                  tabIndex={active ? 0 : -1}
                  onClick={() => setTab(entry.id)}
                  onKeyDown={(event) => handleTabKeyDown(event, index)}
                  className={cn(
                    TAB_BASE,
                    active
                      ? "bg-surface-4 text-cream shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]"
                      : "text-cream-dim hover:text-cream",
                  )}
                >
                  <Icon
                    className={cn("size-3.5", active ? "text-cheese-soft" : "text-cream-faint")}
                    aria-hidden="true"
                  />
                  {entry.label}
                </button>
              );
            })}
          </div>
          <p className="text-[11px] leading-snug text-cream-faint">
            {tab === "basic"
              ? "Saved filters, rule editor, templates, and recent searches"
              : "View-only hidden packet types and capture detail retention"}
          </p>
        </div>

        {tab === "basic" ? (
          <div
            role="tabpanel"
            id="filters-panel-basic"
            aria-labelledby="filters-tab-basic"
            className="flex min-w-0 flex-col gap-3"
          >
            <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,1fr)_430px]">
              <SavedFiltersSection
                filters={filters}
                enabledCount={enabledCount}
                editingId={editingId}
                packetCount={packets.length}
                ruleStats={ruleStats}
                pendingToggleIds={pendingToggleIds}
                deletingId={deletingId}
                onNew={() => openNewDraft()}
                onSelect={(target) => editorRef.current?.openRule(target)}
                onApply={(target) => applyQuery(target.query)}
                onDuplicate={(target) => void handleDuplicate(target)}
                onExport={handleExportOne}
                onDelete={(target) => void handleDelete(target)}
                onToggle={(target, enabled) => void handleToggle(target, enabled)}
                onImport={() => setImportOpen(true)}
                onCopyAll={() => void handleCopyAll()}
                onExportAll={handleExportAll}
              />
              <FilterEditor ref={editorRef} onEditingIdChange={setEditingId} />
            </div>

            <TemplatesSection onUseTemplate={handleUseTemplate} />

            <RecentSearchesCard
              recents={recentSearches}
              onApply={applyQuery}
              onSaveAsFilter={handleSaveRecentAsFilter}
              onClear={handleClearRecent}
            />
          </div>
        ) : (
          <div
            role="tabpanel"
            id="filters-panel-advanced"
            aria-labelledby="filters-tab-advanced"
            className="flex min-w-0 flex-col gap-3"
          >
            <CaptureDetailLevelsCard />
            <HiddenPacketTypesCard />
          </div>
        )}

        <p className="px-1 pb-1 text-center text-[11px] leading-relaxed text-cream-faint">
          Filters only observe traffic — saved rules highlight rows, raise alerts, or exclude
          packets from the capture buffer; hidden packet types only hide rows in Monitor; detail
          levels control what is retained for new captures. None block or modify what is sent to the
          server.
        </p>
      </div>

      {importOpen ? (
        <ImportFiltersModal
          existingCount={filters.length}
          onClose={() => setImportOpen(false)}
          onImported={handleImported}
        />
      ) : null}

      {profilesOpen ? <FilterProfilesModal onClose={() => setProfilesOpen(false)} /> : null}

      {queryRefOpen ? (
        <QueryReferenceModal
          onClose={() => setQueryRefOpen(false)}
          onTry={(query) => {
            setQueryRefOpen(false);
            applyQuery(query);
          }}
          onCopyQuery={(query) => void handleCopyQuery(query)}
        />
      ) : null}

      {exportTarget ? (
        <ExportLocationDialog
          title={exportTarget.title}
          description={exportTarget.description}
          filename={exportTarget.filename}
          confirmLabel={exportTarget.confirmLabel}
          onClose={() => setExportTarget(null)}
          onConfirm={handleExportConfirm}
        />
      ) : null}
    </div>
  );
}
