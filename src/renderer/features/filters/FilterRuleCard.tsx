import type { FilterRule } from "@shared/contracts/models";
import { Copy, Download, Pencil, Play, Trash2 } from "lucide-react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { IconButton } from "@/renderer/components/ui/actions/IconButton";
import { Switch } from "@/renderer/components/ui/forms/Switch";
import { InlineCode } from "@/renderer/components/ui/viewers/code/CodeBlock";
import { filterColorMeta } from "@/renderer/lib/filters/filtersUi";
import { formatBytes, formatCount } from "@/renderer/lib/text/format";
import { cn } from "@/renderer/lib/ui/cn";
import { CODE_WELL } from "./FiltersControls";

export interface RuleMatchStats {
  count: number;
  bytes: number;
  contentMatches: number;
}

export interface FilterRuleCardProps {
  rule: FilterRule;
  selected: boolean;
  totalPackets: number;
  stats: RuleMatchStats | undefined;
  toggling: boolean;
  deleting: boolean;
  onSelect: (rule: FilterRule) => void;
  onApply: (rule: FilterRule) => void;
  onDuplicate: (rule: FilterRule) => void;
  onExport: (rule: FilterRule) => void;
  onDelete: (rule: FilterRule) => void;
  onToggle: (rule: FilterRule, enabled: boolean) => void;
}

/** One saved filter row: summary, live match counts, and inline rule actions. */
export function FilterRuleCard({
  rule,
  selected,
  totalPackets,
  stats,
  toggling,
  deleting,
  onSelect,
  onApply,
  onDuplicate,
  onExport,
  onDelete,
  onToggle,
}: FilterRuleCardProps) {
  const color = filterColorMeta(rule.color);

  const actionParts: string[] = [];
  if (rule.actions.highlight) actionParts.push("Highlight");
  if (rule.actions.alert === "toast") actionParts.push("Toast alert");
  if (rule.actions.alert === "desktop") actionParts.push("Desktop alert");
  if (rule.actions.capture === "ignore") actionParts.push("Excludes from capture");
  if (!rule.enabled) actionParts.push("Disabled");

  const resultParts: string[] = [];
  if (stats) {
    resultParts.push(
      `Matches ${formatCount(stats.count)} of ${formatCount(totalPackets)} packets · ${formatBytes(stats.bytes)}`,
    );
    if (stats.contentMatches > 0) {
      resultParts.push(`${formatCount(stats.contentMatches)} content hits`);
    }
  } else {
    resultParts.push("Evaluating matches…");
  }
  const evaluationLine = resultParts.join(" · ");

  return (
    <article
      className={cn(
        "relative transition-colors",
        selected ? "bg-surface-2" : "hover:bg-white/[0.04]",
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "absolute inset-y-3 left-0 w-0.5 rounded-r-full",
          selected ? "bg-cheese" : color.rail,
          rule.enabled || selected ? "opacity-90" : "opacity-35",
        )}
      />

      {/* Full-row hit target for selecting the rule; controls sit above it. */}
      <button
        type="button"
        onClick={() => onSelect(rule)}
        aria-label={`Select filter ${rule.name} for editing`}
        aria-pressed={selected}
        title={`Edit ${rule.name}`}
        className="absolute inset-0 z-10 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-cheese/50"
      />

      <div className="relative flex flex-wrap items-start gap-x-3 gap-y-2 py-3 pl-4 pr-3">
        <div className="min-w-0 flex-1 basis-[250px]">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <span
              aria-hidden="true"
              className={cn(
                "size-2 shrink-0 self-center rounded-full",
                color.dot,
                !rule.enabled && "opacity-40",
              )}
            />
            <h4
              className={cn(
                "min-w-0 break-words text-body font-medium leading-snug",
                rule.enabled ? "text-cream" : "text-cream-dim",
              )}
            >
              {rule.name}
            </h4>
            {actionParts.length > 0 ? (
              <span className="text-caption text-cream-faint">{actionParts.join(" · ")}</span>
            ) : null}
          </div>

          {rule.description ? (
            <p className="mt-1 line-clamp-2 text-caption leading-snug text-cream-faint">
              {rule.description}
            </p>
          ) : null}

          <div className={cn("mt-2 break-words whitespace-pre-wrap", CODE_WELL)}>
            {rule.query ? <InlineCode code={rule.query} language="query" /> : "—"}
          </div>

          <p className="mt-1.5 font-mono text-caption leading-snug tabular-nums text-cream-faint">
            {evaluationLine}
          </p>
        </div>

        <div className="relative z-20 flex shrink-0 flex-wrap items-center justify-end gap-1">
          <Switch
            checked={rule.enabled}
            disabled={toggling || deleting}
            onChange={(next) => onToggle(rule, next)}
            label={`Enable filter ${rule.name}`}
            title={rule.enabled ? "Disable filter" : "Enable filter"}
            className="mr-1"
          />
          <Button
            variant="outline"
            size="xs"
            icon={<Play className="size-3" aria-hidden="true" />}
            onClick={() => onApply(rule)}
            title="Apply this filter in Monitor"
            aria-label={`Apply filter ${rule.name} in Monitor`}
          >
            Apply
          </Button>
          <IconButton
            label={`Edit filter ${rule.name}`}
            icon={<Pencil className="size-3.5" aria-hidden="true" />}
            onClick={() => onSelect(rule)}
            disabled={deleting}
          />
          <IconButton
            label={`Duplicate filter ${rule.name}`}
            icon={<Copy className="size-3.5" aria-hidden="true" />}
            onClick={() => onDuplicate(rule)}
            title="Duplicate as a disabled copy"
            disabled={deleting}
          />
          <IconButton
            label={`Export filter ${rule.name}`}
            icon={<Download className="size-3.5" aria-hidden="true" />}
            onClick={() => onExport(rule)}
            title="Export filter JSON to a chosen location"
            disabled={deleting}
          />
          <IconButton
            label={`Delete filter ${rule.name}`}
            icon={<Trash2 className="size-3.5" aria-hidden="true" />}
            onClick={() => onDelete(rule)}
            tone="danger"
            disabled={deleting}
          />
        </div>
      </div>
    </article>
  );
}
