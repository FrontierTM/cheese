import { Bug, Server } from "lucide-react";
import { useDeferredValue, useMemo, useRef, useState } from "react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { SearchInput } from "@/renderer/components/ui/forms/Input";
import { Select } from "@/renderer/components/ui/forms/select/Select";
import { PageHeader } from "@/renderer/components/ui/layout/PageHeader";
import { STATS_CARD } from "@/renderer/features/monitor/stats/StatsUi";
import { useSearchShortcut } from "@/renderer/lib/hooks/useSearchShortcut";
import { computeCaptureStats } from "@/renderer/lib/stats";
import {
  buildStatsScopeOptions,
  buildStatsScopeSummary,
  resolveStatsScope,
  type StatsScopeSelection,
} from "@/renderer/lib/stats/statsViewModel";
import { formatBytes, formatCount } from "@/renderer/lib/text/format";
import { cn } from "@/renderer/lib/ui/cn";
import { useAppStore } from "@/renderer/store/appStore";
import { EntityBreakdown } from "./EntityBreakdown";

/**
 * Entity lifecycle dashboard: spawns, live counts, peaks, and removals per
 * entity type, derived live from the captured play-state packet summaries.
 */
export function EntitiesView() {
  const packets = useAppStore((state) => state.packets);
  const proxy = useAppStore((state) => state.proxy);
  const setMonitorView = useAppStore((state) => state.setMonitorView);

  const [scope, setScope] = useState<StatsScopeSelection>("all");
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement | null>(null);
  const deferredQuery = useDeferredValue(query);

  const allStats = useMemo(() => computeCaptureStats(packets), [packets]);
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

  useSearchShortcut(searchRef);

  if (allStats.totalPackets === 0) {
    return (
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        <div
          className={cn(
            STATS_CARD,
            "flex h-full min-h-[420px] flex-col items-center justify-center px-6 py-12 text-center",
          )}
        >
          <span
            className="mb-4 inline-flex size-16 items-center justify-center rounded-2xl border border-white/[0.07] bg-surface-2/70 text-cheese-soft shadow-card"
            aria-hidden="true"
          >
            <Bug className="size-7" />
          </span>
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-cheese-soft/90">
            Entities
          </p>
          <h2 className="mt-2 text-[18px] font-semibold tracking-[-0.015em] text-cream">
            No entities to analyze yet
          </h2>
          <p className="mt-1.5 max-w-[340px] text-[12.5px] leading-relaxed text-cream-dim">
            Join a server through Cheese and this page will show every entity spawned, alive, and
            removed in the captured play stream.
          </p>
          <Button
            variant="outline"
            size="sm"
            icon={<Server className="size-3.5" aria-hidden="true" />}
            onClick={() => setMonitorView("packets")}
            className="mt-5"
          >
            Back to Monitor
          </Button>
        </div>
      </div>
    );
  }

  const listening = proxy.status === "listening";
  const { summaryLine } = buildStatsScopeSummary(stats, activeScope);
  const scopeOptions = buildStatsScopeOptions(allStats);
  const showScope = allStats.sessions.length > 1;

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-[1520px] flex-col gap-3 p-3">
        <PageHeader
          sectionLabel="Entity overview"
          icon={Bug}
          title="Entities"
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
              {showScope ? (
                <Select
                  aria-label="Entity stats scope"
                  title="Limit entities to a single session"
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
                id="entities-filter"
                aria-label="Filter entities"
                placeholder="Filter entities..."
                value={query}
                onValueChange={setQuery}
                onClear={() => {
                  setQuery("");
                  searchRef.current?.focus();
                }}
                clearLabel="Clear entity filter"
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
            </>
          }
        />

        <EntityBreakdown entities={stats.entities} query={deferredQuery} />

        <p className="px-1 pb-1 text-center text-[11px] leading-relaxed text-cream-faint">
          Computed live from the full in-memory capture ({formatCount(allStats.totalPackets)}{" "}
          packets, {formatBytes(allStats.totalBytes)}) · every entity packet stays available until
          you clear the capture or close Cheese.
        </p>
      </div>
    </div>
  );
}
