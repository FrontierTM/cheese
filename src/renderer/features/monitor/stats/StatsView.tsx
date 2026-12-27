import { statsReportExportBaseName } from "@shared/contracts/exports";
import type { PacketSummary } from "@shared/contracts/models";
import { ChartColumn, Check, CircleAlert, Copy, Download, X } from "lucide-react";
import { useDeferredValue, useMemo, useRef, useState } from "react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { SearchInput } from "@/renderer/components/ui/forms/Input";
import { Select } from "@/renderer/components/ui/forms/select/Select";
import { PageHeader } from "@/renderer/components/ui/layout/PageHeader";
import { ExportLocationDialog } from "@/renderer/features/transfer/ExportLocationDialog";
import { useCopyFeedback } from "@/renderer/lib/hooks/useCopyFeedback";
import { useSearchShortcut } from "@/renderer/lib/hooks/useSearchShortcut";
import { useTextExport } from "@/renderer/lib/hooks/useTextExport";
import {
  buildStatsReport,
  computeCaptureStats,
  type PacketGroupStat,
  type SessionStat,
} from "@/renderer/lib/stats";
import {
  buildStatsScopeOptions,
  buildStatsScopeSummary,
  buildStatsTableSummary,
  packetQueryTerm,
  resolveStatsScope,
  type StatsScopeSelection,
} from "@/renderer/lib/stats/statsViewModel";
import { formatBytes, formatCount } from "@/renderer/lib/text/format";
import { cn } from "@/renderer/lib/ui/cn";
import { useAppStore } from "@/renderer/store/appStore";
import { KpiCards } from "./KpiCards";
import { LargestPacketsCard } from "./LargestPacketsCard";
import { PacketBreakdown } from "./PacketBreakdown";
import { SessionsCard } from "./SessionsCard";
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

  const [scope, setScope] = useState<StatsScopeSelection>("all");
  const [query, setQuery] = useState("");
  const { copyState, copy } = useCopyFeedback(1800);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const deferredQuery = useDeferredValue(query);

  const allStats = useMemo(() => computeCaptureStats(packets), [packets]);

  // A scope whose session disappeared (capture cleared or packets deleted)
  // falls back to all sessions.
  const activeScope = resolveStatsScope(scope, allStats);

  const scopedPackets = useMemo(
    () =>
      activeScope === "all"
        ? packets
        : packets.filter((packet) => packet.sessionId === activeScope),
    [packets, activeScope],
  );
  const stats = useMemo(
    () => (activeScope === "all" ? allStats : computeCaptureStats(scopedPackets)),
    [activeScope, allStats, scopedPackets],
  );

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
    const target = scopedPackets.find(
      (packet) =>
        packet.direction === group.direction &&
        packet.name === group.name &&
        packet.state === group.state,
    );
    const packetTerm = packetQueryTerm(group.name);
    const query = activeScope === "all" ? packetTerm : `session:${activeScope} ${packetTerm}`;
    openInMonitor({
      filters: { direction: group.direction, query },
      packetId: target?.id ?? null,
    });
  };

  const handleOpenPacket = (packet: PacketSummary) => {
    openInMonitor({ filters: { direction: "all", query: "" }, packetId: packet.id });
  };

  const handleOpenPacketId = (packetId: number) => {
    openInMonitor({ filters: { direction: "all", query: "" }, packetId });
  };

  const handleOpenSession = (session: SessionStat) => {
    const target = packets.find((packet) => packet.sessionId === session.sessionId);
    openInMonitor({
      filters: { direction: "all", query: `session:${session.sessionId}` },
      packetId: target?.id ?? null,
    });
  };

  if (allStats.totalPackets === 0) {
    return <StatsEmptyState onBackToMonitor={() => setMonitorView("packets")} />;
  }

  const listening = proxy.status === "listening";
  const { scopeLabel, summaryLine } = buildStatsScopeSummary(stats, activeScope);

  const showSessionsCard = allStats.sessions.length > 1;
  const scopeOptions = buildStatsScopeOptions(allStats);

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
          icon={ChartColumn}
          title="Traffic Stats"
          badge={
            listening ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-mint/25 bg-mint/[0.08] px-2 py-0.5 text-[10px] font-medium leading-none text-mint">
                <span className="live-dot size-1.5 rounded-full bg-mint" aria-hidden="true" />
                Live
              </span>
            ) : undefined
          }
          meta={<span title={summaryLine}>{summaryLine}</span>}
          actions={
            <>
              {showSessionsCard ? (
                <Select
                  aria-label="Stats scope"
                  title="Limit stats to a single session"
                  value={activeScope === "all" ? "all" : String(activeScope)}
                  options={scopeOptions}
                  onChange={(next) => setScope(next === "all" ? "all" : Number(next))}
                  searchLabel="Search sessions"
                  searchPlaceholder="Search sessions…"
                  emptyMessage="No sessions available"
                  wrapperClassName="max-w-[230px]"
                  className="h-8 rounded-lg border-line bg-ink/50 pl-2.5 pr-2 text-[12px]"
                />
              ) : null}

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
                className="h-8 rounded-lg border-line bg-ink/50 pl-8 pr-8 text-[12.5px] text-cream placeholder:text-cream-faint/80 focus:border-cheese/60 focus:bg-ink/50 focus:ring-cheese/15"
              />

              <button
                type="button"
                onClick={() => void handleCopyReport()}
                title="Copy a Markdown summary of this scope"
                className={cn(
                  "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-[12.5px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-cheese/50",
                  copyState === "copied"
                    ? "border-mint/40 bg-mint/10 text-mint"
                    : copyState === "failed"
                      ? "border-rose-400/40 bg-rose-500/10 text-rose-200"
                      : "border-line-strong/80 bg-surface-2/80 text-cream-dim hover:border-line-strong hover:bg-surface-3 hover:text-cream",
                )}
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
              </button>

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
              <p className="mt-0.5 text-[11.5px] leading-snug text-cream-faint">
                Counts, bandwidth, and per-second averages per packet type · percentages are shares
                of each direction · click a row to inspect it in Monitor
              </p>
            </div>
            {tableSummary ? (
              <div className="flex items-center gap-2 text-[11.5px] text-cream-dim">
                <span className="tabular-nums">
                  {formatCount(tableSummary.matches)} of {formatCount(tableSummary.total)} packet{" "}
                  {tableSummary.total === 1 ? "type" : "types"} match{" "}
                  <span className="font-mono text-cream">“{trimmedQuery}”</span>
                </span>
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md border border-line bg-surface-2 px-2 text-[11px] font-medium text-cream-dim outline-none transition-colors hover:border-line-strong hover:text-cream focus-visible:ring-2 focus-visible:ring-cheese/50"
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
          <TrafficTimeline packets={scopedPackets} />
          <StateBreakdown
            states={stats.states}
            totalPackets={stats.totalPackets}
            totalBytes={stats.totalBytes}
          />
        </div>

        <div
          className={cn("grid min-w-0 gap-3 md:grid-cols-2", showSessionsCard && "xl:grid-cols-3")}
        >
          <SizeHistogram
            buckets={stats.sizeBuckets}
            percentiles={stats.sizePercentiles}
            totalPackets={stats.totalPackets}
            totalBytes={stats.totalBytes}
          />
          <LargestPacketsCard packets={stats.largestPackets} onOpen={handleOpenPacket} />
          {showSessionsCard ? (
            <SessionsCard
              sessions={stats.sessions}
              totalBytes={stats.totalBytes}
              onOpen={handleOpenSession}
            />
          ) : null}
        </div>

        <p className="px-1 pb-1 text-center text-[11px] leading-relaxed text-cream-faint">
          Computed live from the full in-memory capture ({formatCount(allStats.totalPackets)}{" "}
          packets, {formatBytes(allStats.totalBytes)}) · every packet stays available until you
          clear the capture or close Cheese.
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
