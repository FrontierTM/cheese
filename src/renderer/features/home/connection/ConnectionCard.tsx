import type { ConnectionSettings, FieldErrors } from "@shared/contracts/models";
import { hasErrors, validateSettings } from "@shared/validation/validation";
import { Cable, Check, CircleAlert, Wifi } from "lucide-react";
import { type SubmitEvent, useEffect, useState } from "react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { Spinner } from "@/renderer/components/ui/feedback/Spinner";
import { describedBy, Field } from "@/renderer/components/ui/forms/Field";
import { Input } from "@/renderer/components/ui/forms/Input";
import { Select } from "@/renderer/components/ui/forms/select/Select";
import { Card, CardHeader } from "@/renderer/components/ui/layout/Card";
import { parsePortInput, portInputValue } from "@/renderer/lib/text/format";
import { type SettingsSync, useAppStore } from "@/renderer/store/appStore";
import { ConnectionAdvancedSections } from "./ConnectionAdvancedSections";
import { FOCUS_ORDER, INPUT_IDS, TARGET_HINT, VERSION_HINT } from "./connectionFormModel";

export function ConnectionCard() {
  const settings = useAppStore((state) => state.settings);
  const catalog = useAppStore((state) => state.catalog);
  const accounts = useAppStore((state) => state.accounts);
  const settingsSync = useAppStore((state) => state.settingsSync);
  const setDraft = useAppStore((state) => state.setDraft);
  const startListening = useAppStore((state) => state.startListening);
  const showError = useAppStore((state) => state.showError);

  const [errors, setErrors] = useState<FieldErrors>({});
  const [submitting, setSubmitting] = useState(false);
  const [listenOpen, setListenOpen] = useState(false);
  const [spoofOpen, setSpoofOpen] = useState(false);
  const [forgeFmlOpen, setForgeFmlOpen] = useState(false);

  const update = (patch: Partial<ConnectionSettings>) => setDraft(patch);

  // Field errors stay until the next submit attempt, but the "select an
  // account" notice clears as soon as a valid account is selected.
  const hasSelectedAccount = accounts.some((account) => account.id === settings.selectedAccountId);
  useEffect(() => {
    if (!hasSelectedAccount) return;
    setErrors((current) =>
      current.selectedAccountId ? { ...current, selectedAccountId: undefined } : current,
    );
  }, [hasSelectedAccount]);

  const handleSubmit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;

    // Errors are recomputed on every attempt, clearing any stale messages.
    const nextErrors = validateSettings(settings, accounts, catalog.versions);
    setErrors(nextErrors);

    if (nextErrors.listenHost || nextErrors.listenPort) setListenOpen(true);
    if (nextErrors.spoofHost || nextErrors.spoofUuid) setSpoofOpen(true);
    if (nextErrors.forgeFml) setForgeFmlOpen(true);

    const firstInvalid = FOCUS_ORDER.find((field) => nextErrors[field]);
    if (firstInvalid) {
      window.requestAnimationFrame(() => {
        document.getElementById(INPUT_IDS[firstInvalid])?.focus();
      });
      return;
    }
    if (hasErrors(nextErrors)) return;

    setSubmitting(true);
    const result = await startListening(settings);
    setSubmitting(false);
    if (!result.ok) showError(result.error);
  };

  const versionSelectable = catalog.versions.length > 0;
  const versionInCatalog = catalog.versions.includes(settings.version);

  return (
    <Card>
      <CardHeader
        icon={Cable}
        tone="accent"
        title="Connection"
        description="Choose where Cheese sends your client and where it listens for it."
      />

      <form onSubmit={handleSubmit} noValidate className="space-y-4 px-5 pb-5 sm:px-6 sm:pb-6">
        <div className="grid grid-cols-[minmax(0,1fr)_118px] gap-3">
          <Field
            id={INPUT_IDS.targetHost}
            label="Target host"
            error={errors.targetHost}
            hint={TARGET_HINT}
          >
            <Input
              id={INPUT_IDS.targetHost}
              name="targetHost"
              type="text"
              value={settings.targetHost}
              onValueChange={(targetHost) => update({ targetHost })}
              placeholder="play.example.com:25565"
              autoComplete="off"
              spellCheck={false}
              autoCapitalize="off"
              aria-invalid={errors.targetHost ? true : undefined}
              aria-describedby={describedBy(INPUT_IDS.targetHost, errors.targetHost, TARGET_HINT)}
              className="font-mono"
            />
          </Field>

          <Field id={INPUT_IDS.targetPort} label="Port" error={errors.targetPort}>
            <Input
              id={INPUT_IDS.targetPort}
              name="targetPort"
              type="number"
              inputMode="numeric"
              min={1}
              max={65535}
              step={1}
              value={portInputValue(settings.targetPort)}
              onValueChange={(value) => update({ targetPort: parsePortInput(value) })}
              placeholder="25565"
              aria-invalid={errors.targetPort ? true : undefined}
              aria-describedby={describedBy(INPUT_IDS.targetPort, errors.targetPort)}
              className="font-mono tabular-nums"
            />
          </Field>
        </div>

        <Field
          id={INPUT_IDS.version}
          label="Minecraft version"
          error={errors.version}
          hint={VERSION_HINT}
        >
          <Select
            id={INPUT_IDS.version}
            name="version"
            value={settings.version}
            options={[
              ...(versionSelectable && !versionInCatalog
                ? [{ value: settings.version, label: settings.version || "Select a version" }]
                : []),
              ...(versionSelectable
                ? catalog.versions.map((version) => ({ value: version, label: version }))
                : []),
            ]}
            onChange={(version) => update({ version })}
            disabled={!versionSelectable}
            placeholder="No versions available"
            searchLabel="Search Minecraft versions"
            searchPlaceholder="Search versions…"
            emptyMessage="No versions available"
            aria-invalid={errors.version ? true : undefined}
            aria-describedby={describedBy(INPUT_IDS.version, errors.version, VERSION_HINT)}
            className="font-mono text-[12.5px]"
            menuClassName="font-mono"
          />
        </Field>

        <ConnectionAdvancedSections
          settings={settings}
          errors={errors}
          listenOpen={listenOpen}
          spoofOpen={spoofOpen}
          forgeFmlOpen={forgeFmlOpen}
          onListenToggle={() => setListenOpen((open) => !open)}
          onSpoofToggle={() => setSpoofOpen((open) => !open)}
          onForgeFmlToggle={() => setForgeFmlOpen((open) => !open)}
          update={update}
        />

        <div className="mt-1 flex flex-col gap-3 border-t border-line/70 pt-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-h-[18px] min-w-0 flex-1 space-y-1.5">
            {errors.selectedAccountId ? (
              <p
                id={INPUT_IDS.selectedAccountId}
                role="alert"
                tabIndex={-1}
                className="flex items-start gap-1.5 text-[12px] leading-snug text-rose-400 outline-none"
              >
                <CircleAlert className="mt-[1px] size-3.5 shrink-0" aria-hidden="true" />
                <span>{errors.selectedAccountId}</span>
              </p>
            ) : null}
            <SyncStatus sync={settingsSync} />
          </div>

          <Button
            type="submit"
            variant="primary"
            loading={submitting}
            icon={<Wifi className="size-4" aria-hidden="true" />}
            className="h-11 w-full text-[14px] sm:w-auto sm:min-w-[196px]"
          >
            {submitting ? "Starting…" : "Start listening"}
          </Button>
        </div>
      </form>
    </Card>
  );
}

function SyncStatus({ sync }: { sync: SettingsSync }) {
  if (sync.status === "idle") return null;

  if (sync.status === "pending" || sync.status === "saving") {
    return (
      <p className="flex items-center gap-1.5 text-[11.5px] text-cream-faint" aria-live="polite">
        <Spinner className="size-3" />
        Saving changes…
      </p>
    );
  }

  if (sync.status === "saved") {
    return (
      <p className="flex items-center gap-1.5 text-[11.5px] text-cream-faint" aria-live="polite">
        <Check className="size-3 text-mint" aria-hidden="true" />
        Settings saved
      </p>
    );
  }

  return (
    <p
      className="flex items-start gap-1.5 text-[11.5px] leading-snug text-amber-300/90"
      title={sync.error.message}
    >
      <CircleAlert className="mt-px size-3 shrink-0" aria-hidden="true" />
      <span className="line-clamp-2" title={sync.error.message}>
        Draft not saved — {sync.error.message}
      </span>
    </p>
  );
}
