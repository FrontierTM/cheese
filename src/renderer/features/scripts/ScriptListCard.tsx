import { MAX_SCRIPTS, type ScriptRecord, type ScriptRuntimeStatus } from "@shared/scripts";
import { Plus } from "lucide-react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { Switch } from "@/renderer/components/ui/forms/Switch";
import { PanelHeader } from "@/renderer/components/ui/layout/Card";
import { STATS_CARD } from "@/renderer/features/monitor/stats/StatsUi";
import { statusMetaFor } from "@/renderer/lib/scripts/scriptsUi";
import { cn } from "@/renderer/lib/ui/cn";

export interface ScriptListCardProps {
  scripts: readonly ScriptRecord[];
  statuses: Readonly<Record<string, ScriptRuntimeStatus>>;
  selectedId: string | null;
  togglingIds: ReadonlySet<string>;
  onSelect: (script: ScriptRecord) => void;
  onToggle: (script: ScriptRecord, enabled: boolean) => void;
  onNew: () => void;
}

/** Script list panel: flat divided rows with status, selection, and instant enable toggles. */
export function ScriptListCard({
  scripts,
  statuses,
  selectedId,
  togglingIds,
  onSelect,
  onToggle,
  onNew,
}: ScriptListCardProps) {
  return (
    <section aria-label="Scripts" className={cn(STATS_CARD, "flex min-w-0 flex-col")}>
      <PanelHeader
        title="Your scripts"
        badge={
          <span className="font-mono text-caption tabular-nums text-cream-faint">
            {scripts.length} of {MAX_SCRIPTS}
          </span>
        }
      />

      {scripts.length === 0 ? (
        <div className="flex flex-col items-center justify-center px-6 py-10 text-center">
          <h4 className="text-title font-semibold text-cream">No scripts yet</h4>
          <p className="mt-1 max-w-[320px] font-minecraft text-body leading-relaxed text-cream-dim">
            Write a JavaScript handler for packet or session events to inspect, drop, rewrite, or
            send packets while the proxy runs.
          </p>
          <Button
            variant="primary"
            size="sm"
            icon={<Plus className="size-3.5" aria-hidden="true" />}
            onClick={onNew}
            className="mt-4"
          >
            New script
          </Button>
        </div>
      ) : (
        <ul className="divide-y divide-line">
          {scripts.map((script) => {
            const status = statuses[script.id];
            const meta = statusMetaFor(status, script.enabled);
            const selected = selectedId === script.id;
            return (
              <li
                key={script.id}
                className={cn(
                  "flex items-start gap-3 px-4 py-3 transition-colors",
                  selected ? "bg-surface-2" : "hover:bg-white/[0.02]",
                )}
              >
                <button
                  type="button"
                  aria-current={selected ? "true" : undefined}
                  onClick={() => onSelect(script)}
                  className="min-w-0 flex-1 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-cheese/50"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <span
                      aria-hidden="true"
                      className={cn("size-1.5 shrink-0 rounded-full", meta.dot)}
                    />
                    <span className="truncate text-body font-medium text-cream">{script.name}</span>
                    <span
                      className={cn(
                        "shrink-0 rounded border px-1.5 py-0.5 text-micro font-medium leading-none",
                        meta.chip,
                      )}
                    >
                      {meta.label}
                    </span>
                  </span>
                  <span className="mt-1 block truncate font-minecraft text-label leading-snug text-cream-faint">
                    {script.description || "No description"}
                  </span>
                  {script.enabled && status?.state === "error" && status.lastError ? (
                    <span className="mt-1 block truncate font-mono text-caption text-rose-300">
                      {status.lastError}
                    </span>
                  ) : null}
                </button>
                <Switch
                  checked={script.enabled}
                  label={`${script.enabled ? "Disable" : "Enable"} ${script.name}`}
                  disabled={togglingIds.has(script.id)}
                  onChange={(checked) => onToggle(script, checked)}
                  className="mt-0.5"
                />
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
