import { statsReportExportBaseName } from "@shared/contracts/exports";
import type { PacketSummary } from "@shared/contracts/models";
import { Check, CircleAlert, Copy, Download, X } from "lucide-react";
import { useDeferredValue, useMemo, useRef, useState } from "react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { SearchInput } from "@/renderer/components/ui/forms/Input";
import { PageHeader } from "@/renderer/components/ui/layout/PageHeader";
import { ExportLocationDialog } from "@/renderer/features/transfer/ExportLocationDialog";
import { useCopyFeedback } from "@/renderer/lib/hooks/useCopyFeedback";
import { useSearchShortcut } from "@/renderer/lib/hooks/useSearchShortcut";
import { useTextExport } from "@/renderer/lib/hooks/useTextExport";
import { buildStatsReport, computeCaptureStats, type PacketGroupStat } from "@/renderer/lib/stats";
import {
  buildStatsScopeSummary,
  buildStatsTableSummary,
  packetQueryTerm,
} from "@/renderer/lib/stats/statsViewModel";
import { formatBytes, formatCount } from "@/renderer/lib/text/format";
import { useAppStore } from "@/renderer/store/appStore";
import { KpiCards } from "./KpiCards";
import { LargestPacketsCard } from "./LargestPacketsCard";
import { PacketBreakdown } from "./PacketBreakdown";
import { SizeHistogram } from "./SizeHistogram";
import { StateBreakdown } from "./StateBreakdown";
import { StatsEmptyState } from "./StatsEmptyState";
import { SECTION_TITLE } from "./StatsUi";
import { TrafficTimeline } from "./TrafficTimeline";

/**
 * Traffic stats dashboard shown inside the Monitor stage. Everything is derived
 * in the renderer from the captured packet summaries, so it stays live as
 * packets arrive and needs no extra RPCs or stored state.
 */
export function StatsView() {
  const packets = useAppStore((state) => state.packets);
  const proxy = useAppStore((state) => state.proxy);
  const pushToast = useAppStore((state) => state.pushToast);
  const openInMonitor = useAppStore((state) => state.openInMonitor);
  const setMonitorView = useAppStore((state) => state.setMonitorView);
  const { exportTarget, setExportTarget, handleExportConfirm } = useTextExport();

  const [query, setQuery] = useState("");
  const { copyState, copy } = useCopyFeedback(1800);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const deferredQuery = useDeferredValue(query);

  const stats = useMemo(() => computeCaptureStats(packets), [packets]);

  // "/" focuses the stats packet filter from anywhere outside a field or dialog,
  // matching the Monitor packet search shortcut.
  useSearchShortcut(searchRef);

  const trimmedQuery = deferredQuery.trim();
  const tableSummary = useMemo(
    () => buildStatsTableSummary(stats, trimmedQuery),
    [stats, trimmedQuery],
  );

  const handleInspectGroup = (group: PacketGroupStat) => {
    // Store packets are newest-first, so the first match is the newest packet.
    const target = packets.find(
      (packet) =>
        packet.direction === group.direction &&
        packet.name === group.name &&
        packet.state === group.state,
    );
    openInMonitor({
      filters: { direction: group.direction, query: packetQueryTerm(group.name) },
      packetId: target?.id ?? null,
    });
  };

  const handleOpenPacket = (packet: PacketSummary) => {
    openInMonitor({ filters: { direction: "all", query: "" }, packetId: packet.id });
  };

  const handleOpenPacketId = (packetId: number) => {
    openInMonitor({ filters: { direction: "all", query: "" }, packetId });
  };

  if (stats.totalPackets === 0) {
    return <StatsEmptyState onBackToMonitor={() => setMonitorView("packets")} />;
  }

  const listening = proxy.status === "listening";
  const { scopeLabel, summaryLine } = buildStatsScopeSummary(stats);

  const handleCopyReport = async () => {
    const report = buildStatsReport(stats, { scopeLabel, generatedAt: Date.now() });
    const copied = await copy(report);
    if (!copied) {
      pushToast({
        kind: "error",
        title: "Couldn't copy stats report",
        description: "Cheese couldn't write to the clipboard. Try again.",
      });
    }
  };

  const handleExportReport = () => {
    const baseName = statsReportExportBaseName(scopeLabel);
    setExportTarget({
      title: "Save stats report",
      description: `Export the Markdown traffic summary for ${scopeLabel} as a .md file.`,
      filename: `${baseName}.md`,
      baseName,
      extension: "md",
      content: buildStatsReport(stats, { scopeLabel, generatedAt: Date.now() }),
      successTitle: "Stats report exported",
      successDetail: scopeLabel,
      confirmLabel: "Export here",
    });
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-[1520px] flex-col gap-3 p-3">
        <PageHeader
          sectionLabel="Stats overview"
          title="Traffic Stats"
          badge={
            listening ? (
              <span className="inline-flex items-center gap-1.5 text-caption font-medium text-mint">
                <span className="size-1.5 rounded-full bg-mint" aria-hidden="true" />
                Live
              </span>
            ) : undefined
          }
          meta={<span title={summaryLine}>{summaryLine}</span>}
          actions={
            <>
              <SearchInput
                ref={searchRef}
                id="stats-packet-filter"
                aria-label="Filter stats packets"
                placeholder="Filter packet names..."
                value={query}
                onValueChange={setQuery}
                onClear={() => {
                  setQuery("");
                  searchRef.current?.focus();
                }}
                clearLabel="Clear packet filter"
                onKeyDown={(event) => {
                  if (event.key !== "Escape") return;
                  if (query) {
                    event.preventDefault();
                    setQuery("");
                  } else {
                    searchRef.current?.blur();
                  }
                }}
                autoComplete="off"
                spellCheck={false}
                wrapperClassName="w-[180px] sm:w-[220px]"
                className="h-8 rounded-md border-line bg-surface-2 pl-8 pr-8 text-label"
              />

              <Button
                variant="outline"
                size="sm"
                onClick={() => void handleCopyReport()}
                title="Copy a Markdown summary of this scope"
                className="h-8"
              >
                {copyState === "copied" ? (
                  <Check className="size-3.5" aria-hidden="true" />
                ) : copyState === "failed" ? (
                  <CircleAlert className="size-3.5" aria-hidden="true" />
                ) : (
                  <Copy className="size-3.5" aria-hidden="true" />
                )}
                <span aria-live="polite">
                  {copyState === "copied"
                    ? "Copied"
                    : copyState === "failed"
                      ? "Copy failed"
                      : "Copy report"}
                </span>
              </Button>

              <Button
                variant="outline"
                size="sm"
                icon={<Download className="size-3.5" aria-hidden="true" />}
                onClick={handleExportReport}
                title="Choose a location and export this Markdown summary as a .md file"
                className="h-8"
              >
                Export report
              </Button>
            </>
          }
        />

        <KpiCards stats={stats} onOpenPacketId={handleOpenPacketId} />

        <section aria-label="Packet breakdown" className="flex min-w-0 flex-col gap-2">
          <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-1.5 px-0.5">
            <div className="min-w-0">
              <h3 className={SECTION_TITLE}>Packet breakdown</h3>
              <p className="mt-0.5 font-minecraft text-label leading-snug text-cream-faint">
                Counts, bandwidth, and per-second averages per packet type · percentages are shares
                of each direction · click a row to inspect it in Monitor
              </p>
            </div>
            {tableSummary ? (
              <div className="flex items-center gap-2 text-caption text-cream-dim">
                <span className="tabular-nums">
                  {formatCount(tableSummary.matches)} of {formatCount(tableSummary.total)} packet{" "}
                  {tableSummary.total === 1 ? "type" : "types"} match{" "}
                  <span className="font-mono text-cream">“{trimmedQuery}”</span>
                </span>
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  className="inline-flex h-6 shrink-0 items-center gap-1 rounded border border-line bg-surface-2 px-2 text-caption font-medium text-cream-dim outline-none transition-colors hover:border-line-strong hover:text-cream focus-visible:ring-2 focus-visible:ring-cheese/50"
                >
                  <X className="size-3" aria-hidden="true" />
                  Clear filter
                </button>
              </div>
            ) : null}
          </div>
          <PacketBreakdown
            incoming={stats.incoming}
            outgoing={stats.outgoing}
            query={deferredQuery}
            onInspect={handleInspectGroup}
          />
        </section>

        <div className="grid min-w-0 gap-3 lg:grid-cols-[minmax(0,1fr)_330px] xl:grid-cols-[minmax(0,1fr)_360px]">
          <TrafficTimeline packets={packets} />
          <StateBreakdown
            states={stats.states}
            totalPackets={stats.totalPackets}
            totalBytes={stats.totalBytes}
          />
        </div>

        <div className="grid min-w-0 gap-3 md:grid-cols-2">
          <SizeHistogram
            buckets={stats.sizeBuckets}
            percentiles={stats.sizePercentiles}
            totalPackets={stats.totalPackets}
            totalBytes={stats.totalBytes}
          />
          <LargestPacketsCard packets={stats.largestPackets} onOpen={handleOpenPacket} />
        </div>

        <p className="px-1 pb-1 text-center font-minecraft text-label leading-relaxed text-cream-faint">
          Computed live from the full in-memory capture ({formatCount(stats.totalPackets)} packets,{" "}
          {formatBytes(stats.totalBytes)}) · every packet stays available until you clear the
          capture or close Cheese.
        </p>
      </div>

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
