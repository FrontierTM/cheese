import { Bug } from "lucide-react";
import { useState } from "react";
import { EntityIcon } from "@/renderer/components/ui/identity/EntityIcon";
import { STATS_CARD } from "@/renderer/features/monitor/stats/StatsUi";
import type { EntityStats, EntityTypeStat } from "@/renderer/lib/stats";
import { formatClock, formatCount, formatPercent, formatShare } from "@/renderer/lib/text/format";
import { cn } from "@/renderer/lib/ui/cn";
import { PlayerRosterModal, PlayerRosterTrigger } from "./PlayerRoster";

interface EntityBreakdownProps {
  entities: EntityStats;
  /** Case-insensitive entity filter (label, canonical type, or category). */
  query?: string;
}

function lifetimeTitle(entity: EntityTypeStat): string {
  if (entity.firstTimestamp === entity.lastTimestamp) {
    return `Seen at ${formatClock(entity.firstTimestamp)}`;
  }
  return `Seen ${formatClock(entity.firstTimestamp)} → ${formatClock(entity.lastTimestamp)}`;
}

function matchesEntityQuery(entity: EntityTypeStat, query: string): boolean {
  if (!query) return true;
  const needle = query.toLowerCase();
  return (
    entity.label.toLowerCase().includes(needle) ||
    entity.type.toLowerCase().includes(needle) ||
    entity.category.toLowerCase().includes(needle)
  );
}

/**
 * Entity lifecycle summary derived from play-state spawn/remove packets:
 * totals, per-type counts, survival, and peak simultaneous entities.
 */
export function EntityBreakdown({ entities, query = "" }: EntityBreakdownProps) {
  const [playersOpen, setPlayersOpen] = useState(false);
  const trimmedQuery = query.trim();
  const rows = trimmedQuery
    ? entities.types.filter((entity) => matchesEntityQuery(entity, trimmedQuery))
    : entities.types;
  const hasSpawns = entities.totalSpawns > 0;
  const typeCount = entities.types.length;

  return (
    <>
      <section
        aria-label="Entity breakdown"
        className={cn(STATS_CARD, "flex min-w-0 flex-col overflow-hidden")}
      >
        <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line/70 px-4 py-3">
          <span
            aria-hidden="true"
            className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg border border-line bg-surface-2 text-cheese-soft"
          >
            <Bug className="size-4" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-cream">
                Entity breakdown
              </h3>
              <span className="rounded-full border border-line bg-surface-2/70 px-2 py-0.5 font-mono text-[10px] tabular-nums text-cream-dim">
                {trimmedQuery
                  ? `${formatCount(rows.length)} of ${formatCount(typeCount)}`
                  : `${formatCount(typeCount)}`}{" "}
                {typeCount === 1 ? "type" : "types"}
              </span>
              {entities.metadataOnlySkipped > 0 ? (
                <span
                  title="Entity spawn or remove packets captured as metadata-only cannot be counted"
                  className="rounded-full border border-amber-400/25 bg-amber-400/[0.08] px-2 py-0.5 font-mono text-[10px] tabular-nums text-amber-300"
                >
                  {formatCount(entities.metadataOnlySkipped)} metadata-only skipped
                </span>
              ) : null}
            </div>
            <p className="mt-0.5 text-[11.5px] leading-snug text-cream-faint">
              Spawns, live counts, and peaks from incoming play-state entity packets across all
              supported Java versions
            </p>
          </div>
        </header>

        <div className="grid grid-cols-2 gap-2 border-b border-line/70 px-4 py-3 sm:grid-cols-4">
          <EntityMetric label="Spawned" value={formatCount(entities.totalSpawns)} />
          <EntityMetric
            label="Alive at end"
            value={formatCount(entities.alive)}
            tone={entities.alive > 0 ? "mint" : undefined}
          />
          <EntityMetric label="Peak alive" value={formatCount(entities.peakAlive)} />
          <EntityMetric
            label="Destroyed"
            value={formatCount(entities.destroyed)}
            hint={
              entities.unknownRemovals > 0
                ? `${formatCount(entities.unknownRemovals)} unmatched removal${entities.unknownRemovals === 1 ? "" : "s"}`
                : undefined
            }
          />
        </div>

        {hasSpawns ? (
          <>
            {rows.length > 0 ? (
              <div className="min-h-0 overflow-x-auto">
                <table className="w-full min-w-[620px] border-collapse">
                  <caption className="sr-only">
                    Entity spawns, live counts, peaks, removals, and share by entity type
                  </caption>
                  <thead>
                    <tr className="text-[10px] font-medium uppercase tracking-[0.14em] text-cream-faint">
                      <th scope="col" className="px-4 py-2 text-left font-medium">
                        Entity
                      </th>
                      <th scope="col" className="px-2 py-2 text-right font-medium">
                        Spawned
                      </th>
                      <th scope="col" className="px-2 py-2 text-right font-medium">
                        Alive
                      </th>
                      <th scope="col" className="px-2 py-2 text-right font-medium">
                        Peak
                      </th>
                      <th scope="col" className="px-2 py-2 text-right font-medium">
                        Destroyed
                      </th>
                      <th scope="col" className="py-2 pl-2 pr-4 text-right font-medium">
                        Share
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((entity) => {
                      const isPlayerRoster =
                        entity.type === "player" && entities.playerSkins.length > 0;
                      const identity = (
                        <span className="min-w-0">
                          <span
                            className="block truncate text-[12.5px] font-medium leading-tight text-cream"
                            title={entity.label}
                          >
                            {entity.label}
                          </span>
                          <span
                            className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10.5px] leading-none text-cream-faint"
                            title={lifetimeTitle(entity)}
                          >
                            <span className="rounded-[4px] border border-line bg-surface-2/70 px-1.5 py-[2px] font-mono text-[9.5px] text-cream-dim">
                              {entity.category}
                            </span>
                            <span className="truncate font-mono text-[10px]">{entity.type}</span>
                            <span aria-hidden="true">·</span>
                            <span>
                              {formatCount(entity.sessions)}{" "}
                              {entity.sessions === 1 ? "session" : "sessions"}
                            </span>
                            {isPlayerRoster ? (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-cheese-soft/90">
                                  {formatCount(entities.playerSkins.length)}{" "}
                                  {entities.playerSkins.length === 1 ? "player" : "players"}
                                </span>
                              </>
                            ) : null}
                          </span>
                        </span>
                      );
                      return (
                        <tr
                          key={entity.type}
                          className="border-t border-line/50 align-middle transition-colors hover:bg-white/[0.025]"
                        >
                          <th scope="row" className="px-4 py-2 text-left font-normal">
                            {isPlayerRoster ? (
                              <PlayerRosterTrigger
                                players={entities.playerSkins}
                                onOpen={() => setPlayersOpen(true)}
                              >
                                {identity}
                              </PlayerRosterTrigger>
                            ) : (
                              <span className="flex min-w-0 items-center gap-2.5">
                                <EntityIcon type={entity.type} size={24} />
                                {identity}
                              </span>
                            )}
                          </th>
                          <td className="px-2 py-2 text-right font-mono text-[11.5px] tabular-nums text-cream">
                            {formatCount(entity.spawned)}
                          </td>
                          <td
                            className={cn(
                              "px-2 py-2 text-right font-mono text-[11.5px] tabular-nums",
                              entity.alive > 0 ? "text-mint" : "text-cream-faint",
                            )}
                          >
                            {formatCount(entity.alive)}
                          </td>
                          <td className="px-2 py-2 text-right font-mono text-[11.5px] tabular-nums text-cream-dim">
                            {formatCount(entity.peakAlive)}
                          </td>
                          <td className="px-2 py-2 text-right font-mono text-[11.5px] tabular-nums text-cream-dim">
                            {formatCount(entity.destroyed)}
                          </td>
                          <td className="py-2 pl-2 pr-4 text-right">
                            <span className="flex items-center justify-end gap-2">
                              <span
                                aria-hidden="true"
                                className="hidden h-1.5 w-[64px] overflow-hidden rounded-full bg-surface-2 sm:block"
                              >
                                <span
                                  className="block h-full rounded-full bg-cheese/80"
                                  style={{ width: `${Math.max(2, entity.spawnShare * 100)}%` }}
                                />
                              </span>
                              <span
                                className="w-[58px] shrink-0 font-mono text-[11px] tabular-nums text-cream-dim"
                                title={`${formatShare(entity.survivalRate)} of spawned entities still alive at the end of the capture`}
                              >
                                {formatPercent(entity.spawned, entities.totalSpawns)}
                              </span>
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="flex flex-col items-center px-4 py-7 text-center">
                <p className="text-[12.5px] font-medium text-cream">
                  No entity types match “{trimmedQuery}”
                </p>
                <p className="mt-1 text-[11.5px] text-cream-faint">
                  Try an entity name, category, or canonical type such as{" "}
                  <span className="font-mono">zombie</span>.
                </p>
              </div>
            )}

            <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-line/70 px-4 py-2 text-[10.5px] text-cream-faint">
              <span>
                {formatCount(entities.trackedSessions)} tracked{" "}
                {entities.trackedSessions === 1 ? "session" : "sessions"}
                {entities.unknownRemovals > 0
                  ? ` · ${formatCount(entities.unknownRemovals)} unmatched removal${entities.unknownRemovals === 1 ? "" : "s"}`
                  : ""}
              </span>
              <span>
                {trimmedQuery
                  ? `Showing ${formatCount(rows.length)} of ${formatCount(typeCount)} entity types`
                  : `${formatCount(typeCount)} entity ${typeCount === 1 ? "type" : "types"} in this scope`}
              </span>
            </footer>
          </>
        ) : (
          <div className="flex flex-col items-center px-4 py-7 text-center">
            <span
              aria-hidden="true"
              className="inline-flex size-9 items-center justify-center rounded-xl border border-line bg-surface-2 text-cream-faint"
            >
              <Bug className="size-4" />
            </span>
            <p className="mt-2.5 text-[12.5px] font-medium text-cream">No entity spawns captured</p>
            <p className="mt-1 max-w-[420px] text-[11.5px] leading-relaxed text-cream-faint">
              Entity counts appear when the captured server-to-client play stream includes spawn and
              remove packets such as <span className="font-mono">spawn_entity</span>,{" "}
              <span className="font-mono">named_entity_spawn</span>, and{" "}
              <span className="font-mono">entity_destroy</span>.
            </p>
          </div>
        )}
      </section>

      <PlayerRosterModal
        open={playersOpen}
        onClose={() => setPlayersOpen(false)}
        players={entities.playerSkins}
      />
    </>
  );
}

function EntityMetric({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: "mint";
}) {
  return (
    <div
      title={hint}
      className="min-w-0 rounded-lg border border-line/70 bg-surface-2/35 px-3 py-2"
    >
      <div className="font-mono text-[10px] uppercase tracking-[0.12em] text-cream-faint">
        {label}
      </div>
      <div
        className={cn(
          "mt-0.5 font-mono text-[18px] font-semibold leading-none tabular-nums",
          tone === "mint" ? "text-mint" : "text-cream",
        )}
      >
        {value}
      </div>
      {hint ? <div className="mt-1 truncate text-[10px] text-cream-faint">{hint}</div> : null}
    </div>
  );
}
