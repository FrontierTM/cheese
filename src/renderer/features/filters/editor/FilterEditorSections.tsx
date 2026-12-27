import type { FilterAlertMode, FilterCaptureMode, FilterRuleInput } from "@shared/contracts/models";
import {
  type FilterRuleFieldErrors,
  MAX_FILTER_DESCRIPTION,
  MAX_FILTER_NAME,
} from "@shared/filters/filters";
import type { ParsedSearchQuery } from "@shared/search";
import { Bell, CircleAlert, EyeOff, Sparkles, TriangleAlert } from "lucide-react";
import type { Ref } from "react";
import { Input } from "@/renderer/components/ui/forms/Input";
import { Label } from "@/renderer/components/ui/forms/Label";
import { Switch } from "@/renderer/components/ui/forms/Switch";
import { FieldError, FilterSelect } from "@/renderer/features/filters/FiltersControls";
import { SECTION_TITLE } from "@/renderer/features/monitor/stats/StatsUi";
import {
  FILTER_COLOR_ORDER,
  type FilterColorMeta,
  filterColorMeta,
} from "@/renderer/lib/filters/filtersUi";
import { cn } from "@/renderer/lib/ui/cn";

const ALERT_OPTIONS: readonly { value: FilterAlertMode; label: string }[] = [
  { value: "off", label: "Off" },
  { value: "toast", label: "In-app toast" },
  { value: "desktop", label: "Toast + desktop notification" },
];

const CAPTURE_OPTIONS: readonly { value: FilterCaptureMode; label: string }[] = [
  { value: "keep", label: "Keep in capture" },
  { value: "ignore", label: "Exclude from capture" },
];

export interface FilterBasicsSectionProps {
  draft: FilterRuleInput;
  colorMeta: FilterColorMeta;
  nameError?: string;
  descriptionError?: string;
  colorError?: string;
  nameInputRef: Ref<HTMLInputElement>;
  onIdentityChange: (
    patch: Partial<Pick<FilterRuleInput, "name" | "description" | "color">>,
    errorField: keyof FilterRuleFieldErrors,
  ) => void;
}

export function FilterBasicsSection({
  draft,
  colorMeta,
  nameError,
  descriptionError,
  colorError,
  nameInputRef,
  onIdentityChange,
}: FilterBasicsSectionProps) {
  return (
    <>
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="filter-name">Name</Label>
            <span className="font-mono text-micro tabular-nums text-cream-faint">
              {draft.name.length}/{MAX_FILTER_NAME}
            </span>
          </div>
          <Input
            ref={nameInputRef}
            id="filter-name"
            type="text"
            value={draft.name}
            maxLength={MAX_FILTER_NAME}
            placeholder="e.g. Chat & commands"
            autoComplete="off"
            spellCheck={false}
            aria-invalid={nameError ? true : undefined}
            aria-describedby={nameError ? "filter-name-error" : undefined}
            onValueChange={(name) => onIdentityChange({ name }, "name")}
            className="h-9 px-2.5 text-body"
          />
          {nameError ? <FieldError id="filter-name-error" message={nameError} /> : null}
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="filter-description" optional>
              Description
            </Label>
            <span className="font-mono text-micro tabular-nums text-cream-faint">
              {draft.description.length}/{MAX_FILTER_DESCRIPTION}
            </span>
          </div>
          <Input
            id="filter-description"
            type="text"
            value={draft.description}
            maxLength={MAX_FILTER_DESCRIPTION}
            placeholder="What does this filter catch?"
            autoComplete="off"
            spellCheck={false}
            aria-invalid={descriptionError ? true : undefined}
            aria-describedby={descriptionError ? "filter-description-error" : undefined}
            onValueChange={(description) => onIdentityChange({ description }, "description")}
            className="h-9 px-2.5 text-label"
          />
          {descriptionError ? (
            <FieldError id="filter-description-error" message={descriptionError} />
          ) : null}
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <span
            id="filter-color-label"
            className="text-label font-medium leading-none text-cream-dim"
          >
            Color
          </span>
          <span className="text-caption text-cream-faint">{colorMeta.label}</span>
        </div>
        <fieldset
          aria-labelledby="filter-color-label"
          className="m-0 flex min-w-0 flex-wrap items-center gap-1.5 border-0 p-0"
        >
          {FILTER_COLOR_ORDER.map((value) => {
            const meta = filterColorMeta(value);
            const active = draft.color === value;
            return (
              <button
                key={value}
                type="button"
                aria-label={meta.label}
                aria-pressed={active}
                title={meta.label}
                onClick={() => onIdentityChange({ color: value }, "color")}
                className={cn(
                  "inline-flex size-7 items-center justify-center rounded-md border bg-surface-2 outline-none transition-[border-color,box-shadow,background-color] hover:bg-surface-3 focus-visible:ring-2 focus-visible:ring-cheese/50",
                  active ? meta.swatchActive : "border-line",
                )}
              >
                <span className={cn("size-3 rounded-full", meta.dot)} aria-hidden="true" />
              </button>
            );
          })}
        </fieldset>
        {colorError ? <FieldError message={colorError} /> : null}
      </div>
    </>
  );
}

export interface FilterActionsSectionProps {
  actions: FilterRuleInput["actions"];
  colorLabel: string;
  actionsError?: string;
  queryState: { trimmed: string; parsed: ParsedSearchQuery };
  actionsSelectRef: Ref<HTMLButtonElement>;
  onPatchActions: (patch: Partial<FilterRuleInput["actions"]>) => void;
}

export function FilterActionsSection({
  actions,
  colorLabel,
  actionsError,
  queryState,
  actionsSelectRef,
  onPatchActions,
}: FilterActionsSectionProps) {
  return (
    <div className="flex flex-col gap-3 border-t border-line pt-3.5">
      <h4 className={SECTION_TITLE}>Actions</h4>

      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-label font-medium text-cream">
            <Sparkles className="size-3.5 shrink-0 text-cream-faint" aria-hidden="true" />
            Highlight matches in Monitor
          </p>
          <p className="mt-1 font-minecraft text-label leading-snug text-cream-faint">
            Tints matching rows with this filter&apos;s color — currently {colorLabel.toLowerCase()}
            .
          </p>
        </div>
        <Switch
          checked={actions.highlight}
          onChange={(checked) => onPatchActions({ highlight: checked })}
          label="Highlight matches in Monitor"
          className="mt-0.5"
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="filter-alert" className="text-cream">
          <Bell className="size-3.5 shrink-0 text-cream-faint" aria-hidden="true" />
          Alert
        </Label>
        <FilterSelect
          id="filter-alert"
          value={actions.alert}
          options={ALERT_OPTIONS}
          onChange={(alert) => onPatchActions({ alert })}
        />
        <p className="font-minecraft text-label leading-snug text-cream-faint">
          Fires when new packets match while listening. Desktop notifications are opt-in and
          rate-limited.
        </p>
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="filter-capture" className="text-cream">
          <EyeOff className="size-3.5 shrink-0 text-cream-faint" aria-hidden="true" />
          Capture
        </Label>
        <FilterSelect
          ref={actionsSelectRef}
          id="filter-capture"
          value={actions.capture}
          options={CAPTURE_OPTIONS}
          onChange={(capture) => onPatchActions({ capture })}
        />
        <p className="font-minecraft text-label leading-snug text-cream-faint">
          Excluded packets never reach the capture buffer; only metadata-only queries can be
          exclusions.
        </p>

        {actions.capture === "ignore" ? (
          <div className="flex items-start gap-2 rounded-md border border-amber-400/30 bg-amber-400/[0.07] px-2.5 py-2 text-caption leading-snug text-amber-100/90">
            <TriangleAlert className="mt-px size-3.5 shrink-0 text-amber-300" aria-hidden="true" />
            <span className="min-w-0">
              Matching packets are skipped before capture — they won&apos;t appear in Monitor,
              exports, or stats.
            </span>
          </div>
        ) : null}

        {actions.capture === "ignore" && queryState.trimmed && queryState.parsed.requiresContent ? (
          <p className="flex items-start gap-1.5 text-caption leading-snug text-rose-300">
            <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden="true" />
            <span className="min-w-0">
              This query scans packet content. Capture exclusions need a metadata-only query
              (packet:, channel:, dir:, state:, origin:, size:, id:, session:, or version:).
            </span>
          </p>
        ) : null}

        {actionsError ? <FieldError id="filter-actions-error" message={actionsError} /> : null}
      </div>

      <p className="font-minecraft text-label leading-snug text-cream-faint">
        Rules never block or modify network traffic.
      </p>
    </div>
  );
}
