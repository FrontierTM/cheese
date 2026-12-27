import type { CaptureExportFormat, McprReplaySummary } from "@shared/contracts/captureFiles";
import { Archive, CircleAlert, Film, ShieldAlert, TriangleAlert } from "lucide-react";
import { Label } from "@/renderer/components/ui/forms/Label";
import { Radio } from "@/renderer/components/ui/forms/Radio";
import { formatCount } from "@/renderer/lib/text/format";
import { cn } from "@/renderer/lib/ui/cn";
import { ImportWarning } from "./CaptureTransferParts";

const EXPORT_FORMATS: readonly {
  value: CaptureExportFormat;
  label: string;
  extension: string;
  description: string;
  icon: typeof Archive;
}[] = [
  {
    value: "cheese",
    label: "Cheese capture",
    extension: ".cheese",
    description:
      "Lossless compressed archive of every captured packet — both directions, metadata-only rows included.",
    icon: Archive,
  },
  {
    value: "mcpr",
    label: "ReplayMod replay",
    extension: ".mcpr",
    description:
      "Watchable clientbound replay for ReplayMod. Uses one Java version; outgoing, status, and metadata-only packets are omitted.",
    icon: Film,
  },
];

export interface CaptureExportPanelProps {
  format: CaptureExportFormat;
  replay: McprReplaySummary | null;
  packetCount: number;
  metadataOnlyCount: number;
  exportError: string | null;
  onFormatChange: (format: CaptureExportFormat) => void;
  onClearError: () => void;
}

export function CaptureExportPanel({
  format,
  replay,
  packetCount,
  metadataOnlyCount,
  exportError,
  onFormatChange,
  onClearError,
}: CaptureExportPanelProps) {
  const replayReady = replay !== null && replay.recordablePackets > 0;

  return (
    <>
      <fieldset className="min-w-0">
        <legend className="text-label font-medium leading-none text-cream-dim">
          Export format
        </legend>
        <div className="mt-1.5 grid gap-2 sm:grid-cols-2">
          {EXPORT_FORMATS.map((option) => {
            const active = format === option.value;
            const inputId = `capture-export-format-${option.value}`;
            const Icon = option.icon;
            return (
              <Label
                key={option.value}
                htmlFor={inputId}
                className={cn(
                  "cursor-pointer flex-col items-stretch gap-1 rounded-md border px-3 py-2.5 leading-snug focus-within:ring-2 focus-within:ring-cheese/50",
                  active
                    ? "border-cheese/50 bg-cheese/[0.08]"
                    : "border-line bg-surface-2 hover:border-line-strong hover:bg-surface-2",
                )}
              >
                <span className="flex items-center gap-2 text-label font-medium text-cream">
                  <Radio
                    id={inputId}
                    name="capture-export-format"
                    value={option.value}
                    checked={active}
                    showFocusRing={false}
                    onChange={() => {
                      onFormatChange(option.value);
                      onClearError();
                    }}
                  />
                  <Icon className="size-3.5 text-cheese-soft" aria-hidden="true" />
                  <span className="min-w-0 flex-1">{option.label}</span>
                  <span className="rounded border border-line bg-ink px-1.5 py-0.5 font-mono text-micro font-normal text-cream-faint">
                    {option.extension}
                  </span>
                </span>
                <span className="pl-[22px] text-caption leading-snug text-cream-faint">
                  {option.description}
                </span>
              </Label>
            );
          })}
        </div>
      </fieldset>

      {format === "cheese" ? (
        <div className="rounded-md border border-line bg-surface-2 px-3 py-2.5 text-caption leading-relaxed text-cream-dim">
          <p>
            <span className="font-medium text-cream">
              {formatCount(packetCount)} captured {packetCount === 1 ? "packet" : "packets"}
            </span>{" "}
            will be stored with both directions, raw bytes, decoded fields, provenance, and validity
            flags.
            {metadataOnlyCount > 0
              ? ` ${formatCount(metadataOnlyCount)} metadata-only ${metadataOnlyCount === 1 ? "row keeps its summary" : "rows keep their summaries"} without payload bytes.`
              : ""}
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-2 rounded-md border border-line bg-surface-2 px-3 py-2.5">
          {replay === null ? (
            <p className="font-minecraft text-label leading-relaxed text-cream-dim">
              Capture a Minecraft session first. ReplayMod exports need clientbound login,
              configuration, or play packets.
            </p>
          ) : replayReady ? (
            <p className="font-minecraft text-label leading-relaxed text-cream-dim">
              <span className="font-medium text-cream">
                {formatCount(replay.recordablePackets)} clientbound{" "}
                {replay.recordablePackets === 1 ? "packet" : "packets"}
              </span>{" "}
              will be written for Java {replay.version}. ReplayMod replays omit outgoing traffic,
              status/handshakes, metadata-only rows, and login encryption/compression packets.{" "}
              {replay.omittedPackets > 0
                ? `${formatCount(replay.omittedPackets)} ${replay.omittedPackets === 1 ? "packet is" : "packets are"} omitted.`
                : "Nothing needs to be omitted."}
            </p>
          ) : (
            <ImportWarning icon={<TriangleAlert className="size-3.5" />}>
              No clientbound login, configuration, or play packets with retained payloads are in
              this capture. Capture a game session or export the full Cheese capture instead.
            </ImportWarning>
          )}
        </div>
      )}

      <p className="flex items-start gap-1.5 font-minecraft text-label leading-snug text-cream-faint">
        <ShieldAlert className="mt-px size-3.5 shrink-0 text-amber-300/80" aria-hidden="true" />
        <span>
          Exports are written locally to the folder you choose (default{" "}
          <span className="font-mono">Downloads/Cheese</span>) and can contain decrypted chat,
          player data, or plugin payloads. Share them only with people you trust.
        </span>
      </p>

      {exportError ? (
        <p
          id="capture-export-error"
          role="alert"
          className="flex items-start gap-1.5 text-caption leading-snug text-rose-300"
        >
          <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words">{exportError}</span>
        </p>
      ) : null}
    </>
  );
}
