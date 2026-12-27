import type { CodecCatalogEntry } from "@shared/codecs";
import { Braces, Download, Pencil, Trash2 } from "lucide-react";
import { IconButton } from "@/renderer/components/ui/actions/IconButton";
import { Switch } from "@/renderer/components/ui/forms/Switch";
import { PillBadge } from "@/renderer/features/filters/FiltersControls";
import { describeCodecField } from "@/renderer/lib/codecs/codecsUi";
import { stateLabel } from "@/renderer/lib/packets/protocol";
import { cn } from "@/renderer/lib/ui/cn";

export function CodecCard({
  codec,
  toggling = false,
  deleting = false,
  onToggle,
  onEdit,
  onExport,
  onDelete,
}: {
  codec: CodecCatalogEntry;
  toggling?: boolean;
  deleting?: boolean;
  onToggle?: (enabled: boolean) => void;
  onEdit?: () => void;
  onExport?: () => void;
  onDelete?: () => void;
}) {
  const fieldLines = codec.fields.slice(0, 6).map((field) => describeCodecField(field));
  const extraFields = codec.fields.length - fieldLines.length;
  const context: string[] = [];
  if (codec.states.length > 0) {
    context.push(codec.states.map((state) => stateLabel(state)).join(", "));
  }
  if (codec.directions.length > 0) {
    context.push(
      codec.directions
        .map((direction) => (direction === "incoming" ? "Server→Client" : "Client→Server"))
        .join(", "),
    );
  }
  if (codec.versions.length > 0) context.push(`Java ${codec.versions.join(", ")}`);

  const dimmed = codec.builtin ? false : !codec.enabled;

  return (
    <article
      className={cn(
        "rounded-xl border border-line/80 bg-surface-2/35 p-4 transition-colors hover:border-line-strong/80",
        dimmed && "opacity-60",
      )}
    >
      <div className="flex items-start gap-2.5">
        <span
          aria-hidden="true"
          className={cn(
            "mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-md border",
            codec.builtin
              ? "border-sky-400/25 bg-sky-400/10 text-sky-300"
              : "border-cheese/25 bg-cheese/10 text-cheese-soft",
          )}
        >
          <Braces className="size-3.5" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h4 className="truncate text-[13px] font-semibold tracking-[-0.005em] text-cream">
              {codec.name}
            </h4>
            <PillBadge
              className={cn(
                "uppercase tracking-[0.12em]",
                codec.builtin
                  ? "border-sky-400/30 bg-sky-400/10 text-sky-300"
                  : "border-cheese/30 bg-cheese/10 text-cheese-soft",
              )}
            >
              {codec.builtin ? "Built-in" : "Custom"}
            </PillBadge>
            <span className="truncate font-mono text-[10px] text-cream-faint" title={codec.id}>
              {codec.id}
            </span>
          </div>
          {codec.description ? (
            <p className="mt-1 text-[11.5px] leading-relaxed text-cream-dim">{codec.description}</p>
          ) : null}
        </div>
        {codec.builtin ? (
          <span className="mt-0.5 inline-flex h-5 shrink-0 items-center rounded-full border border-line bg-ink/40 px-2 font-mono text-[9.5px] uppercase tracking-[0.12em] text-cream-faint">
            Always on
          </span>
        ) : (
          <div className="flex shrink-0 items-center gap-1.5">
            <Switch
              checked={codec.enabled}
              onChange={(enabled) => onToggle?.(enabled)}
              disabled={toggling || deleting}
              label={`${codec.enabled ? "Disable" : "Enable"} codec ${codec.name}`}
            />
            <IconButton
              label={`Edit codec ${codec.name}`}
              title="Edit codec"
              icon={<Pencil className="size-3.5" aria-hidden="true" />}
              disabled={deleting || toggling}
              onClick={() => onEdit?.()}
            />
            <IconButton
              label={`Export codec ${codec.name}`}
              title="Export codec JSON to a chosen location"
              icon={<Download className="size-3.5" aria-hidden="true" />}
              disabled={deleting || toggling}
              onClick={() => onExport?.()}
            />
            <IconButton
              label={`Delete codec ${codec.name}`}
              title={deleting ? "Deleting…" : "Delete codec"}
              icon={<Trash2 className="size-3.5" aria-hidden="true" />}
              disabled={deleting || toggling}
              onClick={() => onDelete?.()}
              className="text-rose-300 hover:bg-rose-500/10 hover:text-rose-200"
            />
          </div>
        )}
      </div>

      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        {codec.channels.map((channel) => (
          <span
            key={channel}
            className="inline-flex items-center rounded-md border border-mint/25 bg-mint/[0.07] px-1.5 py-[3px] font-mono text-[10px] leading-none text-mint"
            title={`Channel ${channel}`}
          >
            {channel}
          </span>
        ))}
        {context.map((entry) => (
          <span
            key={entry}
            className="inline-flex items-center rounded-md border border-line bg-surface-2/70 px-1.5 py-[3px] text-[10px] leading-none text-cream-dim"
          >
            {entry}
          </span>
        ))}
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {fieldLines.map((line) => (
          <span
            key={line}
            className="inline-flex max-w-full items-center truncate rounded-md border border-line bg-ink/35 px-1.5 py-[3px] font-mono text-[10px] leading-none text-cream-dim"
            title={line}
          >
            {line}
          </span>
        ))}
        {extraFields > 0 ? (
          <span className="font-mono text-[10px] text-cream-faint">+{extraFields} more fields</span>
        ) : null}
      </div>
    </article>
  );
}
