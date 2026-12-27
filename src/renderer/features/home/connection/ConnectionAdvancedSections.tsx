import type { ConnectionSettings, FieldErrors } from "@shared/contracts/models";
import {
  describeForgeFmlSuffix,
  FORGE_FML_PRESETS,
  normalizeForgeFml,
} from "@shared/protocol/forge";
import { ChevronDown, Fingerprint, Puzzle, Router } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { describedBy, Field } from "@/renderer/components/ui/forms/Field";
import { Input } from "@/renderer/components/ui/forms/Input";
import { parsePortInput, portInputValue } from "@/renderer/lib/text/format";
import { cn } from "@/renderer/lib/ui/cn";
import {
  FORGE_FML_HINT,
  forgeFmlSummary,
  INPUT_IDS,
  listenSummary,
  spoofSummary,
} from "./connectionFormModel";

function CollapsibleSection({
  id,
  open,
  onToggle,
  icon,
  title,
  summary,
  children,
}: {
  id: string;
  open: boolean;
  onToggle: () => void;
  icon: ReactNode;
  title: string;
  summary: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "overflow-hidden rounded-xl border transition-colors",
        open ? "border-line-strong/70 bg-surface-2/50" : "border-line/80 bg-surface-2/30",
      )}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={`${id}-content`}
        onClick={onToggle}
        className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left outline-none transition-colors hover:bg-white/[0.03] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-cheese/50"
      >
        <span className="shrink-0 text-cream-faint" aria-hidden="true">
          {icon}
        </span>
        <span className="shrink-0 text-[12.5px] font-medium text-cream">{title}</span>
        {!open ? (
          <span className="ml-auto min-w-0 truncate pl-3 font-mono text-[11px] text-cream-faint">
            {summary}
          </span>
        ) : (
          <span className="ml-auto" />
        )}
        <ChevronDown
          className={cn(
            "size-4 shrink-0 text-cream-faint transition-transform duration-200",
            open && "rotate-180",
          )}
          aria-hidden="true"
        />
      </button>
      <div
        id={`${id}-content`}
        hidden={!open}
        className="border-t border-line/70 px-3.5 pb-3.5 pt-3"
      >
        {children}
      </div>
    </div>
  );
}

export interface ConnectionAdvancedSectionsProps {
  settings: ConnectionSettings;
  errors: FieldErrors;
  listenOpen: boolean;
  spoofOpen: boolean;
  forgeFmlOpen: boolean;
  onListenToggle: () => void;
  onSpoofToggle: () => void;
  onForgeFmlToggle: () => void;
  update: (patch: Partial<ConnectionSettings>) => void;
}

export function ConnectionAdvancedSections({
  settings,
  errors,
  listenOpen,
  spoofOpen,
  forgeFmlOpen,
  onListenToggle,
  onSpoofToggle,
  onForgeFmlToggle,
  update,
}: ConnectionAdvancedSectionsProps) {
  return (
    <div className="space-y-1.5">
      <CollapsibleSection
        id="listen-settings"
        open={listenOpen}
        onToggle={onListenToggle}
        icon={<Router className="size-3.5" aria-hidden="true" />}
        title="Listen settings"
        summary={listenSummary(settings)}
      >
        <div className="grid grid-cols-[minmax(0,1fr)_118px] gap-3">
          <Field id={INPUT_IDS.listenHost} label="Listen host" error={errors.listenHost}>
            <Input
              id={INPUT_IDS.listenHost}
              name="listenHost"
              type="text"
              value={settings.listenHost}
              onValueChange={(listenHost) => update({ listenHost })}
              placeholder="127.0.0.1"
              autoComplete="off"
              spellCheck={false}
              aria-invalid={errors.listenHost ? true : undefined}
              aria-describedby={describedBy(INPUT_IDS.listenHost, errors.listenHost)}
              className="font-mono"
            />
          </Field>
          <Field id={INPUT_IDS.listenPort} label="Listen port" error={errors.listenPort}>
            <Input
              id={INPUT_IDS.listenPort}
              name="listenPort"
              type="number"
              inputMode="numeric"
              min={1}
              max={65535}
              step={1}
              value={portInputValue(settings.listenPort)}
              onValueChange={(value) => update({ listenPort: parsePortInput(value) })}
              placeholder="25565"
              aria-invalid={errors.listenPort ? true : undefined}
              aria-describedby={describedBy(INPUT_IDS.listenPort, errors.listenPort)}
              className="font-mono tabular-nums"
            />
          </Field>
        </div>
        <p className="mt-2.5 text-[11.5px] leading-relaxed text-cream-faint">
          Point your Minecraft client at this address once the proxy is listening.
        </p>
      </CollapsibleSection>

      <CollapsibleSection
        id="spoof-settings"
        open={spoofOpen}
        onToggle={onSpoofToggle}
        icon={<Fingerprint className="size-3.5" aria-hidden="true" />}
        title="Spoof settings"
        summary={spoofSummary(settings)}
      >
        <div className="grid gap-3 sm:grid-cols-[minmax(0,0.9fr)_minmax(0,1.25fr)]">
          <Field id={INPUT_IDS.spoofHost} label="Spoof host" optional error={errors.spoofHost}>
            <Input
              id={INPUT_IDS.spoofHost}
              name="spoofHost"
              type="text"
              value={settings.spoofHost}
              onValueChange={(spoofHost) => update({ spoofHost })}
              placeholder="203.0.113.42"
              autoComplete="off"
              spellCheck={false}
              aria-invalid={errors.spoofHost ? true : undefined}
              aria-describedby={describedBy(INPUT_IDS.spoofHost, errors.spoofHost)}
              className="font-mono"
            />
          </Field>
          <Field id={INPUT_IDS.spoofUuid} label="Spoof UUID" optional error={errors.spoofUuid}>
            <Input
              id={INPUT_IDS.spoofUuid}
              name="spoofUuid"
              type="text"
              value={settings.spoofUuid}
              onValueChange={(spoofUuid) => update({ spoofUuid })}
              placeholder="00000000-0000-0000-0000-000000000000"
              autoComplete="off"
              spellCheck={false}
              aria-invalid={errors.spoofUuid ? true : undefined}
              aria-describedby={describedBy(INPUT_IDS.spoofUuid, errors.spoofUuid)}
              className="font-mono text-[12px]"
            />
          </Field>
        </div>
        <p className="mt-2.5 text-[11.5px] leading-relaxed text-cream-faint">
          Both fields are optional. Leave them blank to announce the target host and the selected
          account's UUID to the server. A spoofed host changes the handshake address; it cannot
          change your real network address.
        </p>
      </CollapsibleSection>

      <CollapsibleSection
        id="forge-fml-settings"
        open={forgeFmlOpen}
        onToggle={onForgeFmlToggle}
        icon={<Puzzle className="size-3.5" aria-hidden="true" />}
        title="Forge FML"
        summary={forgeFmlSummary(settings)}
      >
        <Field
          id={INPUT_IDS.forgeFml}
          label="Custom Forge FML marker"
          optional
          error={errors.forgeFml}
          hint={FORGE_FML_HINT}
        >
          <Input
            id={INPUT_IDS.forgeFml}
            name="forgeFml"
            type="text"
            value={settings.forgeFml}
            onValueChange={(forgeFml) => update({ forgeFml })}
            placeholder="FML3"
            autoComplete="off"
            spellCheck={false}
            autoCapitalize="off"
            aria-invalid={errors.forgeFml ? true : undefined}
            aria-describedby={describedBy(INPUT_IDS.forgeFml, errors.forgeFml, FORGE_FML_HINT)}
            className="font-mono"
          />
        </Field>
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-cream-faint">
            Presets
          </span>
          {FORGE_FML_PRESETS.map((preset) => {
            const active = normalizeForgeFml(settings.forgeFml) === preset.value;
            return (
              <Button
                key={preset.value}
                type="button"
                size="xs"
                variant="outline"
                onClick={() => update({ forgeFml: preset.value })}
                aria-pressed={active}
                title={`Forge ${preset.era} · ${describeForgeFmlSuffix(preset.value)}`}
                className={cn(
                  "font-mono text-[11px]",
                  active &&
                    "border-cheese/45 bg-cheese/10 text-cheese hover:border-cheese/60 hover:bg-cheese/15",
                )}
              >
                {preset.value}
              </Button>
            );
          })}
          {settings.forgeFml ? (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => update({ forgeFml: "" })}
            >
              Clear
            </Button>
          ) : null}
        </div>
        <p className="mt-2 text-[11.5px] leading-relaxed text-cream-faint">
          Common markers: FML (Forge 1.7–1.12.2), FML2 (1.13–1.17.x), FML3 (1.18–1.20.1), and FORGE
          (1.20.4+). On 26.4+, FORGE becomes the <code className="font-mono">FORGE=0</code>{" "}
          connection property. Type any custom marker if your server expects a different one.
        </p>
      </CollapsibleSection>
    </div>
  );
}
