import type { FilterEvaluation } from "@shared/contracts/models";
import { Copy, Download, ListFilter, Plus, TriangleAlert, Upload, X } from "lucide-react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { IconButton } from "@/renderer/components/ui/actions/IconButton";
import { PageHeader } from "@/renderer/components/ui/layout/PageHeader";
import { formatBytes, formatCount } from "@/renderer/lib/text/format";

export interface FiltersOverviewProps {
  hasFilters: boolean;
  statsLine: string;
  filterEvaluation: FilterEvaluation;
  showExclusionNote: boolean;
  importReport: string[] | null;
  onNew: () => void;
  onImport: () => void;
  onCopyAll: () => void;
  onExportAll: () => void;
  onDismissImportReport: () => void;
}

export function FiltersOverview({
  hasFilters,
  statsLine,
  filterEvaluation,
  showExclusionNote,
  importReport,
  onNew,
  onImport,
  onCopyAll,
  onExportAll,
  onDismissImportReport,
}: FiltersOverviewProps) {
  return (
    <>
      <div className="flex flex-col gap-3">
        <PageHeader
          sectionLabel="Filters overview"
          icon={ListFilter}
          title="Filters"
          meta={statsLine}
          description="Saved searches, highlight colors, alerts, capture exclusions, named profiles, capture detail levels, and view-only hidden packet types for your packets."
          actions={
            <>
              <Button
                variant="primary"
                size="sm"
                icon={<Plus className="size-3.5" aria-hidden="true" />}
                onClick={onNew}
              >
                New filter
              </Button>
              <Button
                variant="outline"
                size="sm"
                icon={<Upload className="size-3.5" aria-hidden="true" />}
                onClick={onImport}
              >
                Import
              </Button>
              <Button
                variant="outline"
                size="sm"
                icon={<Copy className="size-3.5" aria-hidden="true" />}
                disabled={!hasFilters}
                onClick={onCopyAll}
                title={
                  !hasFilters ? "Save a filter before exporting" : "Copy all saved filters as JSON"
                }
              >
                Copy JSON
              </Button>
              <Button
                variant="outline"
                size="sm"
                icon={<Download className="size-3.5" aria-hidden="true" />}
                disabled={!hasFilters}
                onClick={onExportAll}
                title={
                  !hasFilters
                    ? "Save a filter before exporting"
                    : "Choose a location and export all saved filters as JSON"
                }
              >
                Export JSON
              </Button>
            </>
          }
        />

        {showExclusionNote ? (
          <div className="flex flex-wrap items-start gap-x-2 gap-y-1 rounded-xl border border-amber-400/25 bg-amber-400/[0.06] px-3.5 py-2.5 text-[11.5px] leading-snug text-amber-100/90">
            <TriangleAlert className="mt-px size-3.5 shrink-0 text-amber-300" aria-hidden="true" />
            <span className="min-w-0 flex-1 basis-[260px]">
              Capture exclusions active — excluded packets are skipped before they enter the capture
              buffer and can&apos;t be inspected, exported, or resent.
            </span>
            <span className="shrink-0 font-mono text-[11px] tabular-nums text-amber-200">
              {formatCount(filterEvaluation.ignoredPackets)} ignored ·{" "}
              {formatBytes(filterEvaluation.ignoredBytes)}
            </span>
          </div>
        ) : null}
      </div>

      {importReport ? (
        <section
          aria-label="Import report"
          className="flex items-start gap-2.5 rounded-xl border border-amber-400/25 bg-amber-400/[0.06] px-3.5 py-2.5 text-[11.5px] leading-relaxed text-amber-100/90"
        >
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-amber-300" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="font-medium text-amber-100">
              Some imported filters were skipped ({importReport.length})
            </p>
            <ul className="mt-1 list-disc space-y-0.5 pl-4">
              {importReport.map((reason) => (
                <li key={reason} className="break-words">
                  {reason}
                </li>
              ))}
            </ul>
          </div>
          <IconButton
            label="Dismiss import report"
            title="Dismiss"
            icon={<X className="size-3.5" aria-hidden="true" />}
            onClick={onDismissImportReport}
            className="-mr-1 -mt-1 text-amber-200/80 hover:bg-amber-400/10 hover:text-amber-100"
          />
        </section>
      ) : null}
    </>
  );
}
