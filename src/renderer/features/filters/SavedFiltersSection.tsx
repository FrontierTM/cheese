import type { FilterRule } from "@shared/contracts/models";
import { Copy, Download, ListFilter, Plus, Upload } from "lucide-react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { SECTION_TITLE, STATS_CARD } from "@/renderer/features/monitor/stats/StatsUi";
import { formatCount } from "@/renderer/lib/text/format";
import { cn } from "@/renderer/lib/ui/cn";
import { FilterRuleCard, type RuleMatchStats } from "./FilterRuleCard";
import { CARD_HEADER } from "./FiltersControls";

export interface SavedFiltersSectionProps {
  filters: readonly FilterRule[];
  enabledCount: number;
  editingId: string | null;
  packetCount: number;
  ruleStats: ReadonlyMap<string, RuleMatchStats>;
  pendingToggleIds: ReadonlySet<string>;
  deletingId: string | null;
  onNew: () => void;
  onSelect: (rule: FilterRule) => void;
  onApply: (rule: FilterRule) => void;
  onDuplicate: (rule: FilterRule) => void;
  onExport: (rule: FilterRule) => void;
  onDelete: (rule: FilterRule) => void;
  onToggle: (rule: FilterRule, enabled: boolean) => void;
  onImport: () => void;
  onCopyAll: () => void;
  onExportAll: () => void;
}

export function SavedFiltersSection({
  filters,
  enabledCount,
  editingId,
  packetCount,
  ruleStats,
  pendingToggleIds,
  deletingId,
  onNew,
  onSelect,
  onApply,
  onDuplicate,
  onExport,
  onDelete,
  onToggle,
  onImport,
  onCopyAll,
  onExportAll,
}: SavedFiltersSectionProps) {
  return (
    <section aria-label="Saved filters" className={cn(STATS_CARD, "flex min-w-0 flex-col")}>
      <div className={CARD_HEADER}>
        <div className="min-w-0">
          <h3 className={SECTION_TITLE}>Saved filters</h3>
          <p className="mt-0.5 text-[11.5px] leading-snug text-cream-faint">
            Select a filter to edit it · Apply opens its query in Monitor
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-1.5">
          {filters.length > 0 ? (
            <span className="inline-flex h-6 shrink-0 items-center rounded-full border border-line bg-surface-2 px-2 font-mono text-[10.5px] tabular-nums text-cream-dim">
              {formatCount(enabledCount)} of {formatCount(filters.length)} active
            </span>
          ) : null}
          <Button
            variant="outline"
            size="xs"
            icon={<Upload className="size-3" aria-hidden="true" />}
            onClick={onImport}
            title="Import filters from JSON"
          >
            Import
          </Button>
          <Button
            variant="outline"
            size="xs"
            icon={<Copy className="size-3" aria-hidden="true" />}
            disabled={filters.length === 0}
            onClick={onCopyAll}
            title={
              filters.length === 0
                ? "Save a filter before exporting"
                : "Copy all saved filters as JSON"
            }
          >
            Copy JSON
          </Button>
          <Button
            variant="outline"
            size="xs"
            icon={<Download className="size-3" aria-hidden="true" />}
            disabled={filters.length === 0}
            onClick={onExportAll}
            title={
              filters.length === 0
                ? "Save a filter before exporting"
                : "Choose a location and export all saved filters as JSON"
            }
          >
            Export JSON
          </Button>
        </div>
      </div>

      {filters.length === 0 ? (
        <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
          <span
            className="inline-flex size-11 items-center justify-center rounded-xl border border-line-strong/70 bg-surface-2 text-cheese-soft"
            aria-hidden="true"
          >
            <ListFilter className="size-5" />
          </span>
          <h4 className="mt-3 text-[14px] font-semibold tracking-[-0.01em] text-cream">
            No saved filters yet
          </h4>
          <p className="mt-1 max-w-[380px] text-[12px] leading-relaxed text-cream-dim">
            Create a filter from scratch, use a template, or press Enter on a Monitor search and
            choose Save as filter.
          </p>
          <Button
            variant="primary"
            size="sm"
            icon={<Plus className="size-3.5" aria-hidden="true" />}
            onClick={onNew}
            className="mt-4"
          >
            New filter
          </Button>
        </div>
      ) : (
        <ul className="flex flex-col gap-2 p-3">
          {filters.map((rule) => (
            <li key={rule.id}>
              <FilterRuleCard
                rule={rule}
                selected={editingId === rule.id}
                totalPackets={packetCount}
                stats={ruleStats.get(rule.id)}
                toggling={pendingToggleIds.has(rule.id)}
                deleting={deletingId === rule.id}
                onSelect={onSelect}
                onApply={onApply}
                onDuplicate={onDuplicate}
                onExport={onExport}
                onDelete={onDelete}
                onToggle={onToggle}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
