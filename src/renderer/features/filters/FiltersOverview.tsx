import type { FilterEvaluation } from "@shared/contracts/models";
import { BookOpen, Layers, ListFilter, Plus, TriangleAlert, X } from "lucide-react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { IconButton } from "@/renderer/components/ui/actions/IconButton";
import { PageHeader } from "@/renderer/components/ui/layout/PageHeader";
import { formatBytes, formatCount } from "@/renderer/lib/text/format";

export interface FiltersOverviewProps {
  statsLine: string;
  activeProfileName: string | null;
  filterEvaluation: FilterEvaluation;
  showExclusionNote: boolean;
  importReport: string[] | null;
  onNew: () => void;
  onOpenProfiles: () => void;
  onOpenQueryReference: () => void;
  onDismissImportReport: () => void;
}

export function FiltersOverview({
  statsLine,
  activeProfileName,
  filterEvaluation,
  showExclusionNote,
  importReport,
  onNew,
  onOpenProfiles,
  onOpenQueryReference,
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
          description="Create and manage filter rules for highlights, alerts, and capture exclusions."
          actions={
            <>
              <Button
                variant="outline"
                size="sm"
                icon={<Layers className="size-3.5" aria-hidden="true" />}
                onClick={onOpenProfiles}
                title={
                  activeProfileName
                    ? `Manage filter profiles · active: ${activeProfileName}`
                    : "Manage filter profiles"
                }
              >
                Profiles
                {activeProfileName ? (
                  <span className="max-w-[110px] truncate rounded-md border border-cheese/25 bg-cheese/[0.08] px-1.5 py-0.5 font-mono text-[10px] leading-none text-cheese-soft">
                    {activeProfileName}
                  </span>
                ) : null}
              </Button>
              <Button
                variant="outline"
                size="sm"
                icon={<BookOpen className="size-3.5" aria-hidden="true" />}
                onClick={onOpenQueryReference}
                title="Open the query syntax reference"
              >
                Query reference
              </Button>
              <Button
                variant="primary"
                size="sm"
                icon={<Plus className="size-3.5" aria-hidden="true" />}
                onClick={onNew}
              >
                New filter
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
