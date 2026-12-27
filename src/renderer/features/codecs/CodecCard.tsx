import type { CodecCatalogEntry } from "@shared/codecs";
import { Download, Pencil, Trash2 } from "lucide-react";
import { IconButton } from "@/renderer/components/ui/actions/IconButton";
import { Switch } from "@/renderer/components/ui/forms/Switch";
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
    <article className={cn("px-4 py-3.5 transition-colors", dimmed && "opacity-60")}>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <h4 className="truncate text-body font-semibold text-cream">{codec.name}</h4>
            <span className="text-caption text-cream-faint">
              {codec.builtin
                ? "Built-in"
                : codec.enabled
                  ? "Custom · enabled"
                  : "Custom · disabled"}
            </span>
            <span className="truncate font-mono text-caption text-cream-faint" title={codec.id}>
              {codec.id}
            </span>
          </div>
          {codec.description ? (
            <p className="mt-1 font-minecraft text-body leading-relaxed text-cream-dim">
              {codec.description}
            </p>
          ) : null}
        </div>
        {codec.builtin ? (
          <span className="mt-0.5 shrink-0 text-caption text-cream-faint">Always on</span>
        ) : (
          <div className="flex shrink-0 items-center gap-1">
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
              tone="danger"
            />
          </div>
        )}
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-caption leading-relaxed">
        {codec.channels.map((channel) => (
          <span key={channel} className="text-mint" title={`Channel ${channel}`}>
            {channel}
          </span>
        ))}
        {context.map((entry) => (
          <span key={entry} className="text-cream-faint">
            · {entry}
          </span>
        ))}
      </div>

      {fieldLines.length > 0 ? (
        <p
          className="mt-1 line-clamp-2 break-words font-mono text-caption leading-relaxed text-cream-faint"
          title={fieldLines.join(" · ")}
        >
          {fieldLines.join(" · ")}
          {extraFields > 0 ? ` · +${extraFields} more fields` : ""}
        </p>
      ) : null}
    </article>
  );
}
