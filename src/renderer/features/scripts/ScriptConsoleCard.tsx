import { MAX_SCRIPT_LOGS, type ScriptLogEntry } from "@shared/scripts";
import { Eraser } from "lucide-react";
import { useEffect, useRef } from "react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { SegmentedRadio } from "@/renderer/components/ui/forms/SegmentedControl";
import { PanelHeader } from "@/renderer/components/ui/layout/Card";
import { InlineCode } from "@/renderer/components/ui/viewers/code/CodeBlock";
import { STATS_CARD } from "@/renderer/features/monitor/stats/StatsUi";
import { logLevelClass } from "@/renderer/lib/scripts/scriptsUi";
import { isJsonDocument } from "@/renderer/lib/syntax";
import { formatClock } from "@/renderer/lib/text/format";
import { cn } from "@/renderer/lib/ui/cn";

export type ScriptConsoleScope = "all" | "selected";

export interface ScriptConsoleCardProps {
  logs: readonly ScriptLogEntry[];
  totalLogs: number;
  selectedScriptId: string | null;
  selectedScriptName: string;
  scope: ScriptConsoleScope;
  clearing: boolean;
  onScopeChange: (scope: ScriptConsoleScope) => void;
  onClear: () => void;
}

const SCOPE_OPTIONS: readonly { value: ScriptConsoleScope; label: string }[] = [
  { value: "all", label: "All scripts" },
  { value: "selected", label: "This script" },
];

/** Live script console: batched console lines with scope filter and clear action. */
export function ScriptConsoleCard({
  logs,
  totalLogs,
  selectedScriptId,
  selectedScriptName,
  scope,
  clearing,
  onScopeChange,
  onClear,
}: ScriptConsoleCardProps) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const newestLogId = logs.at(-1)?.id ?? null;

  // Keep the newest line visible as logs stream in.
  useEffect(() => {
    if (newestLogId === null) return;
    const element = listRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [newestLogId]);

  const clearLabel =
    scope === "selected" && selectedScriptName
      ? `Clear console for ${selectedScriptName}`
      : "Clear console";

  return (
    <section aria-label="Script console" className={cn(STATS_CARD, "flex min-w-0 flex-col")}>
      <PanelHeader
        title="Console"
        badge={
          <span className="font-mono text-caption tabular-nums text-cream-faint">
            {logs.length === totalLogs
              ? `${totalLogs} / ${MAX_SCRIPT_LOGS}`
              : `${logs.length} of ${totalLogs}`}
          </span>
        }
        trailing={
          <>
            {selectedScriptId ? (
              <SegmentedRadio
                label="Console scope"
                value={scope}
                options={SCOPE_OPTIONS}
                onChange={onScopeChange}
                compact
              />
            ) : null}
            <Button
              variant="outline"
              size="xs"
              icon={<Eraser className="size-3" aria-hidden="true" />}
              loading={clearing}
              disabled={logs.length === 0}
              title={clearLabel}
              onClick={onClear}
            >
              Clear
            </Button>
          </>
        }
      />

      {logs.length === 0 ? (
        <div className="flex flex-col items-center justify-center px-6 py-8 text-center">
          <p className="font-minecraft text-body leading-relaxed text-cream-dim">
            {scope === "selected" && selectedScriptName
              ? `${selectedScriptName} hasn't logged anything yet.`
              : "No console output yet."}
          </p>
          <p className="mt-1 max-w-[420px] font-minecraft text-label leading-relaxed text-cream-faint">
            Call console.log, console.warn, or console.error inside a handler. Lines appear here as
            events run, batched for busy traffic.
          </p>
        </div>
      ) : (
        <div
          ref={listRef}
          role="log"
          aria-label="Script console output"
          className="max-h-[260px] min-h-[96px] overflow-y-auto font-mono text-caption leading-relaxed"
        >
          <ul className="divide-y divide-line/70">
            {logs.map((entry) => (
              <li key={entry.id} className="flex items-start gap-2.5 px-4 py-1.5">
                <span className="w-[56px] shrink-0 text-micro leading-5 tabular-nums text-cream-faint">
                  {formatClock(entry.timestamp).slice(0, 8)}
                </span>
                <span
                  className="max-w-[140px] shrink-0 truncate text-cheese-soft"
                  title={entry.scriptName}
                >
                  {entry.scriptName}
                </span>
                <span
                  className={cn(
                    "w-[36px] shrink-0 text-micro uppercase leading-5",
                    entry.level === "error"
                      ? "text-rose-300"
                      : entry.level === "warn"
                        ? "text-amber-300"
                        : "text-cream-faint",
                  )}
                >
                  {entry.level}
                </span>
                <span
                  className={cn(
                    "min-w-0 flex-1 whitespace-pre-wrap break-words",
                    logLevelClass(entry.level),
                  )}
                >
                  {isJsonDocument(entry.message) ? (
                    <InlineCode code={entry.message} language="json" />
                  ) : (
                    entry.message
                  )}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
