import type { CaptureImportMode, CaptureImportResult } from "@shared/contracts/captureFiles";
import { CircleAlert, CircleCheck, FolderOpen, TriangleAlert } from "lucide-react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { Label } from "@/renderer/components/ui/forms/Label";
import { Radio } from "@/renderer/components/ui/forms/Radio";
import { formatCount } from "@/renderer/lib/text/format";
import { cn } from "@/renderer/lib/ui/cn";
import { ImportWarning } from "./CaptureTransferParts";

const IMPORT_MODES: readonly {
  value: CaptureImportMode;
  label: string;
  description: string;
}[] = [
  {
    value: "append",
    label: "Append to current capture",
    description: "Keeps the current packets and adds the imported ones.",
  },
  {
    value: "replace",
    label: "Replace current capture",
    description: "Clears the current capture first, then imports this file.",
  },
];

export interface PickedCaptureFile {
  path: string;
  filename: string;
}

export interface CaptureImportPanelProps {
  importMode: CaptureImportMode;
  picking: boolean;
  pickedFile: PickedCaptureFile | null;
  importError: string | null;
  importResult: CaptureImportResult | null;
  packetCount: number;
  onModeChange: (mode: CaptureImportMode) => void;
  onPickFile: () => void;
  onClearError: () => void;
}

export function CaptureImportPanel({
  importMode,
  picking,
  pickedFile,
  importError,
  importResult,
  packetCount,
  onModeChange,
  onPickFile,
  onClearError,
}: CaptureImportPanelProps) {
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="capture-import-file">Capture file</Label>
        <div className="flex min-w-0 items-center gap-2">
          <Button
            id="capture-import-file"
            variant="outline"
            size="sm"
            loading={picking}
            icon={<FolderOpen className="size-3.5" aria-hidden="true" />}
            onClick={() => void onPickFile()}
          >
            {picking ? "Opening…" : pickedFile ? "Change file…" : "Choose file…"}
          </Button>
          <span
            title={pickedFile?.path}
            className={cn(
              "min-w-0 flex-1 truncate rounded-md border px-2.5 py-1.5 font-mono text-caption",
              pickedFile
                ? "border-line bg-ink text-cream"
                : "border-dashed border-line bg-ink text-cream-faint",
            )}
          >
            {pickedFile ? pickedFile.filename : "No file selected"}
          </span>
        </div>
        <p className="font-minecraft text-label leading-relaxed text-cream-faint">
          Accepts Cheese <span className="font-mono">.cheese</span> captures and ReplayMod{" "}
          <span className="font-mono">.mcpr</span> replays. MCPR files contain clientbound packets
          only.
        </p>
      </div>

      <fieldset className="min-w-0">
        <legend className="text-label font-medium leading-none text-cream-dim">Import mode</legend>
        <div className="mt-1.5 grid gap-2 sm:grid-cols-2">
          {IMPORT_MODES.map((option) => {
            const active = importMode === option.value;
            const inputId = `capture-import-mode-${option.value}`;
            return (
              <Label
                key={option.value}
                htmlFor={inputId}
                className={cn(
                  "cursor-pointer flex-col items-stretch gap-1 rounded-md border px-2.5 py-2 leading-snug focus-within:ring-2 focus-within:ring-cheese/50",
                  active
                    ? "border-cheese/50 bg-cheese/[0.08]"
                    : "border-line bg-surface-2 hover:border-line-strong hover:bg-surface-2",
                )}
              >
                <span className="flex items-center gap-2 text-label font-medium text-cream">
                  <Radio
                    id={inputId}
                    name="capture-import-mode"
                    value={option.value}
                    checked={active}
                    showFocusRing={false}
                    onChange={() => {
                      onModeChange(option.value);
                      onClearError();
                    }}
                  />
                  {option.label}
                </span>
                <span className="pl-[22px] text-caption leading-snug text-cream-faint">
                  {option.description}
                </span>
              </Label>
            );
          })}
        </div>
      </fieldset>

      {importMode === "replace" && packetCount > 0 ? (
        <ImportWarning icon={<TriangleAlert className="size-3.5" />}>
          Replaces all {formatCount(packetCount)} captured{" "}
          {packetCount === 1 ? "packet" : "packets"}. This can&apos;t be undone.
        </ImportWarning>
      ) : null}

      {importResult ? (
        <div
          role="status"
          aria-label="Import report"
          className={cn(
            "rounded-lg border px-3.5 py-3",
            importResult.warnings.length > 0
              ? "border-amber-400/30 bg-amber-400/[0.06]"
              : "border-emerald-400/30 bg-emerald-400/[0.06]",
          )}
        >
          <div className="flex items-start gap-2.5">
            <span
              className={cn(
                "mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-md border",
                importResult.warnings.length > 0
                  ? "border-amber-400/30 bg-amber-400/10 text-amber-300"
                  : "border-emerald-400/30 bg-emerald-400/10 text-emerald-300",
              )}
              aria-hidden="true"
            >
              {importResult.warnings.length > 0 ? (
                <TriangleAlert className="size-3.5" />
              ) : (
                <CircleCheck className="size-3.5" />
              )}
            </span>
            <div className="min-w-0">
              <p className="text-body font-medium leading-snug text-cream">
                Imported {formatCount(importResult.importedPackets)}{" "}
                {importResult.importedPackets === 1 ? "packet" : "packets"} from{" "}
                {importResult.format === "cheese" ? "Cheese capture" : "ReplayMod replay"}
              </p>
              <p className="mt-1 font-minecraft text-label leading-relaxed text-cream-dim">
                {formatCount(importResult.sessionCount)}{" "}
                {importResult.sessionCount === 1 ? "session" : "sessions"} ·{" "}
                {importResult.mode === "replace"
                  ? `replaced ${formatCount(importResult.replacedPackets)} current ${importResult.replacedPackets === 1 ? "packet" : "packets"}`
                  : "appended to the current capture"}
                {importResult.scope === "clientbound"
                  ? " · clientbound packets only (MCPR has no serverbound stream)"
                  : " · both directions preserved"}
                .
              </p>
            </div>
          </div>
          {importResult.warnings.length > 0 ? (
            <ul className="mt-2.5 list-disc space-y-1 pl-5 text-caption leading-snug text-amber-100/90">
              {importResult.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {importError ? (
        <p
          id="capture-import-error"
          role="alert"
          className="flex items-start gap-1.5 text-caption leading-snug text-rose-300"
        >
          <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words">{importError}</span>
        </p>
      ) : null}
    </>
  );
}
