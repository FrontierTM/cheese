import type { AppPreferences } from "@shared/contracts/models";
import {
  type LogFileFormat,
  type LogStatus,
  MAX_LOG_DIRECTORY_LENGTH,
  MAX_LOG_FILE_SIZE_MB,
  MIN_LOG_FILE_SIZE_MB,
  validateLogSettings,
} from "@shared/settings/logging";
import { Copy, FileText, FolderOpen, Save, TriangleAlert } from "lucide-react";
import { type SyntheticEvent, useEffect, useState } from "react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { IconButton } from "@/renderer/components/ui/actions/IconButton";
import { Field } from "@/renderer/components/ui/forms/Field";
import { Input } from "@/renderer/components/ui/forms/Input";
import { Switch } from "@/renderer/components/ui/forms/Switch";
import { Select } from "@/renderer/components/ui/forms/select/Select";
import { PanelHeader } from "@/renderer/components/ui/layout/Card";
import { STATS_CARD } from "@/renderer/features/monitor/stats/StatsUi";
import { copyToClipboard } from "@/renderer/lib/platform/clipboard";
import { cn } from "@/renderer/lib/ui/cn";
import type { ToastInput } from "@/renderer/store/appStore";

const FORMAT_OPTIONS: readonly { value: LogFileFormat; label: string }[] = [
  { value: "text", label: "Text lines" },
  { value: "jsonl", label: "JSON Lines" },
];

const FIELD_HINT = "text-[11px] leading-snug text-cream-faint";

export interface LoggingSettingsCardProps {
  logging: AppPreferences["logging"];
  logStatus: LogStatus;
  pending: boolean;
  applyPreferences: (update: (current: AppPreferences) => AppPreferences) => Promise<boolean>;
  pushToast: (input: ToastInput) => void;
}

export function LoggingSettingsCard({
  logging,
  logStatus,
  pending,
  applyPreferences,
  pushToast,
}: LoggingSettingsCardProps) {
  const [directoryDraft, setDirectoryDraft] = useState(logging.directory);
  const [maxSizeDraft, setMaxSizeDraft] = useState(String(logging.maxFileSizeMb));
  const [directoryError, setDirectoryError] = useState<string | null>(null);
  const [maxSizeError, setMaxSizeError] = useState<string | null>(null);

  useEffect(() => {
    setDirectoryDraft(logging.directory);
    setDirectoryError(null);
  }, [logging.directory]);

  useEffect(() => {
    setMaxSizeDraft(String(logging.maxFileSizeMb));
    setMaxSizeError(null);
  }, [logging.maxFileSizeMb]);

  const applyLoggingDraft = async (patch: Partial<AppPreferences["logging"]> = {}) => {
    const nextLogging = { ...logging, ...patch };
    const errors = validateLogSettings(nextLogging);
    setDirectoryError(errors.directory ?? null);
    setMaxSizeError(errors.maxFileSizeMb ?? null);
    if (errors.directory || errors.maxFileSizeMb || errors.format) return false;
    const ok = await applyPreferences((current) => ({
      ...current,
      logging: nextLogging,
    }));
    if (ok) setDirectoryDraft(nextLogging.directory);
    return ok;
  };

  const handleLoggingFormSubmit = async (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    const directory = directoryDraft.trim();
    const raw = maxSizeDraft.trim();
    const parsed = Number(raw);
    const errors = validateLogSettings({
      ...logging,
      directory,
      maxFileSizeMb: Number.isInteger(parsed) ? parsed : Number.NaN,
    });
    setDirectoryError(errors.directory ?? null);
    setMaxSizeError(errors.maxFileSizeMb ?? null);
    if (errors.directory || errors.maxFileSizeMb || errors.format) return;
    if (directory === logging.directory && parsed === logging.maxFileSizeMb) {
      setDirectoryDraft(directory);
      setMaxSizeDraft(String(parsed));
      return;
    }
    const ok = await applyPreferences((current) => ({
      ...current,
      logging: { ...current.logging, directory, maxFileSizeMb: parsed },
    }));
    if (ok) {
      setDirectoryDraft(directory);
      setMaxSizeDraft(String(parsed));
    }
  };

  const handleCopyLogPath = async () => {
    if (!logStatus.filePath) return;
    const copied = await copyToClipboard(logStatus.filePath);
    if (copied) {
      pushToast({ kind: "success", title: "Log path copied" });
      return;
    }
    pushToast({
      kind: "error",
      title: "Couldn't copy log path",
      description: "Cheese couldn't write to the clipboard. Try again.",
    });
  };

  return (
    <section aria-label="Logging" className={cn(STATS_CARD, "flex min-w-0 flex-col")}>
      <PanelHeader
        icon={FileText}
        tone="amber"
        title="Logging"
        badge={
          <span
            className={cn(
              "inline-flex h-6 items-center rounded-full border px-2 font-mono text-[10.5px] tabular-nums",
              logging.fileEnabled
                ? "border-mint/30 bg-mint/[0.08] text-mint"
                : "border-line bg-surface-2 text-cream-faint",
            )}
          >
            File saving {logging.fileEnabled ? "on" : "off"}
          </span>
        }
        description="Opt-in packet logging. File saving is disabled by default; logs are written only while listening. Logging uses structured events with pluggable sinks — file output is the only sink enabled for now."
      />

      <div className="flex flex-col gap-4 p-4">
        <div className="flex items-start justify-between gap-4 rounded-lg border border-line/70 bg-surface-2/35 px-3 py-3">
          <div className="min-w-0">
            <p className="text-[12px] font-medium text-cream">Save packet logs to file</p>
            <p className={cn("mt-1", FIELD_HINT)}>
              When enabled, captured packets and session lifecycle events are written to the log
              folder below. Changes take effect immediately for new events.
            </p>
          </div>
          <Switch
            checked={logging.fileEnabled}
            disabled={pending}
            onChange={(fileEnabled) => void applyLoggingDraft({ fileEnabled })}
            label="Save packet logs to file"
            className="mt-0.5"
          />
        </div>

        <form
          onSubmit={(event) => void handleLoggingFormSubmit(event)}
          noValidate
          className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,150px)]"
        >
          <Field
            id="settings-log-directory"
            label="Log folder"
            optional
            error={directoryError ?? undefined}
            hint={
              directoryError
                ? undefined
                : "Leave blank to use Cheese's default app-data logs folder. Relative paths resolve from the app-data folder."
            }
          >
            <Input
              id="settings-log-directory"
              type="text"
              value={directoryDraft}
              maxLength={MAX_LOG_DIRECTORY_LENGTH}
              placeholder="Default app-data logs folder"
              autoComplete="off"
              spellCheck={false}
              disabled={pending}
              invalid={Boolean(directoryError)}
              onValueChange={(value) => {
                setDirectoryDraft(value);
                if (directoryError) setDirectoryError(null);
              }}
              className="h-9 px-2.5 font-mono text-[12px]"
            />
          </Field>

          <Field
            id="settings-log-max-size"
            label="Max file size (MB)"
            error={maxSizeError ?? undefined}
            hint={
              maxSizeError
                ? undefined
                : `A new file starts after ${MIN_LOG_FILE_SIZE_MB}–${MAX_LOG_FILE_SIZE_MB} MB.`
            }
          >
            <Input
              id="settings-log-max-size"
              type="number"
              inputMode="numeric"
              min={MIN_LOG_FILE_SIZE_MB}
              max={MAX_LOG_FILE_SIZE_MB}
              step={1}
              value={maxSizeDraft}
              disabled={pending}
              invalid={Boolean(maxSizeError)}
              onValueChange={(value) => {
                setMaxSizeDraft(value);
                if (maxSizeError) setMaxSizeError(null);
              }}
              className="h-9 px-2.5 font-mono text-[12px] tabular-nums"
            />
          </Field>

          <div className="sm:col-span-2 sm:flex sm:justify-end">
            <Button
              type="submit"
              variant="outline"
              size="sm"
              disabled={pending}
              icon={<Save className="size-3.5" aria-hidden="true" />}
              title="Save the log folder and file size fields"
            >
              Apply path and size
            </Button>
          </div>
        </form>

        <Field
          id="settings-log-format"
          label="Log format"
          hint="Text logs are easy to scan; JSON Lines keeps every field structured for scripts."
        >
          <Select
            id="settings-log-format"
            value={logging.format}
            options={FORMAT_OPTIONS}
            onChange={(format) => void applyLoggingDraft({ format })}
            disabled={pending}
            aria-label="Log format"
            className="text-[12.5px]"
          />
        </Field>

        <div className="flex items-start justify-between gap-4 rounded-lg border border-line/70 bg-surface-2/35 px-3 py-3">
          <div className="min-w-0">
            <p className="text-[12px] font-medium text-cream">Include decoded packet JSON</p>
            <p className={cn("mt-1", FIELD_HINT)}>
              Off by default. Adds sanitized decoded fields to each full-detail packet entry.
              Metadata-only captures never include decoded JSON.
            </p>
            {logging.includeDecoded ? (
              <p className="mt-2 flex items-start gap-1.5 text-[11px] leading-snug text-amber-200/90">
                <TriangleAlert
                  className="mt-px size-3.5 shrink-0 text-amber-300"
                  aria-hidden="true"
                />
                <span>
                  Decoded payloads can contain sensitive data such as chat, inventory, or login
                  plugin payloads. Keep this off unless you need the decoded fields.
                </span>
              </p>
            ) : null}
          </div>
          <Switch
            checked={logging.includeDecoded}
            disabled={pending}
            onChange={(includeDecoded) => void applyLoggingDraft({ includeDecoded })}
            label="Include decoded packet JSON"
            className="mt-0.5"
          />
        </div>

        <fieldset
          aria-label="Logging status"
          className="m-0 flex min-w-0 flex-col gap-2 rounded-lg border border-line/80 bg-surface-2/30 p-3 text-[11.5px]"
        >
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="inline-flex items-center gap-1.5 font-medium text-cream">
              <span
                aria-hidden="true"
                className={cn(
                  "size-1.5 rounded-full",
                  logging.fileEnabled ? "bg-mint" : "bg-cream-faint",
                )}
              />
              {logging.fileEnabled ? "File logging enabled" : "File logging disabled"}
            </span>
            <span className="text-cream-faint">
              {logging.fileEnabled
                ? "New events are batched to disk while listening."
                : "No log file is created while file saving is off."}
            </span>
          </div>

          <div className="grid gap-1.5 sm:grid-cols-[92px_minmax(0,1fr)]">
            <span className="text-cream-faint">Log folder</span>
            <span className="min-w-0 break-all font-mono text-[11px] text-cream-dim">
              {logStatus.resolvedDirectory || "Resolved when settings load"}
            </span>
            <span className="text-cream-faint">Active file</span>
            <span className="flex min-w-0 items-start gap-1.5">
              {logStatus.filePath ? (
                <>
                  <span className="min-w-0 break-all font-mono text-[11px] text-cream-dim">
                    {logStatus.filePath}
                  </span>
                  <IconButton
                    label="Copy active log file path"
                    title="Copy log file path"
                    icon={<Copy className="size-3" aria-hidden="true" />}
                    size="xs"
                    onClick={() => void handleCopyLogPath()}
                    className="shrink-0"
                  />
                </>
              ) : (
                <span className="font-mono text-[11px] text-cream-faint">
                  No file open (file saving is off)
                </span>
              )}
            </span>
          </div>

          {logStatus.lastError ? (
            <p
              role="alert"
              className="flex items-start gap-1.5 rounded-md border border-rose-400/30 bg-rose-500/[0.07] px-2.5 py-2 text-[11px] leading-snug text-rose-200"
            >
              <TriangleAlert className="mt-px size-3.5 shrink-0 text-rose-300" aria-hidden="true" />
              <span className="min-w-0 break-words">
                Last log write failed: {logStatus.lastError}
              </span>
            </p>
          ) : null}
        </fieldset>

        <p className="flex items-start gap-1.5 text-[10.5px] leading-snug text-cream-faint">
          <FolderOpen className="mt-px size-3.5 shrink-0 text-cream-faint" aria-hidden="true" />
          <span>
            Logged packets follow capture policy: packets skipped by a capture detail level of Skip
            or by a capture-exclusion rule are not logged. Console output is not available yet; the
            logger delivers the same structured events to every sink, so a console sink can be added
            later.
          </span>
        </p>
      </div>
    </section>
  );
}
