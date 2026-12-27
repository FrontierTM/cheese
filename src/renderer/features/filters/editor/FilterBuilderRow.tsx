import { X } from "lucide-react";
import type { ReactNode } from "react";
import { IconButton } from "@/renderer/components/ui/actions/IconButton";
import { Input } from "@/renderer/components/ui/forms/Input";
import { FilterSelect } from "@/renderer/features/filters/FiltersControls";
import {
  BUILDER_FIELDS,
  builderFieldMeta,
  type FilterBuilderField,
  type FilterBuilderRow as FilterBuilderRowData,
} from "@/renderer/lib/search/searchUi";
import { cn } from "@/renderer/lib/ui/cn";
import { defaultBuilderValue } from "./filterDraft";

const DIRECTION_VALUES = [
  { value: "in", label: "Incoming (in)" },
  { value: "out", label: "Outgoing (out)" },
] as const;

const STATE_VALUES = [
  { value: "handshake", label: "Handshake" },
  { value: "status", label: "Status" },
  { value: "login", label: "Login" },
  { value: "configuration", label: "Configuration" },
  { value: "play", label: "Play" },
] as const;

const ORIGIN_VALUES = [
  { value: "relayed", label: "Relayed unchanged" },
  { value: "generated", label: "Proxy generated" },
  { value: "rewritten", label: "Proxy rewritten" },
  { value: "proxy", label: "Proxy (generated or rewritten)" },
] as const;

const BUILDER_FIELD_OPTIONS = BUILDER_FIELDS.map((field) => ({
  value: field.value,
  label: field.label,
  description: field.placeholder ? `e.g. ${field.placeholder}` : undefined,
  keywords: [field.input],
}));

export function FilterBuilderRow({
  row,
  index,
  onChange,
  onRemove,
}: {
  row: FilterBuilderRowData;
  index: number;
  onChange: (next: FilterBuilderRowData) => void;
  onRemove: () => void;
}) {
  const meta = builderFieldMeta(row.field);
  const label = `Condition ${index + 1}`;
  const compactSelect = "h-8 pl-2 pr-1.5 text-[11.5px]";
  const compactInput = "h-8 px-2 text-[12px]";
  const compactValueInput = cn(compactInput, "min-w-0 flex-1 basis-[64px]");

  const handleFieldChange = (field: FilterBuilderField) => {
    const nextMeta = builderFieldMeta(field);
    onChange({
      ...row,
      field,
      mode: nextMeta.modes[0]?.value ?? "value",
      value: defaultBuilderValue(field),
      value2: "",
    });
  };

  let valueControl: ReactNode;
  if (meta.input === "dir") {
    valueControl = (
      <FilterSelect
        aria-label={`${label} direction`}
        value={row.value || "in"}
        options={DIRECTION_VALUES}
        onChange={(value) => onChange({ ...row, value })}
        wrapperClassName="min-w-[118px] flex-1"
        className={compactSelect}
      />
    );
  } else if (meta.input === "state") {
    valueControl = (
      <FilterSelect
        aria-label={`${label} protocol state`}
        value={row.value || "handshake"}
        options={STATE_VALUES}
        onChange={(value) => onChange({ ...row, value })}
        wrapperClassName="min-w-[118px] flex-1"
        className={compactSelect}
      />
    );
  } else if (meta.input === "origin") {
    valueControl = (
      <FilterSelect
        aria-label={`${label} packet origin`}
        value={row.value || "relayed"}
        options={ORIGIN_VALUES}
        onChange={(value) => onChange({ ...row, value })}
        wrapperClassName="min-w-[118px] flex-1"
        className={compactSelect}
      />
    );
  } else if (meta.input === "size") {
    valueControl = (
      <div className="flex min-w-0 flex-1 basis-[128px] items-center gap-1.5">
        <Input
          type="text"
          aria-label={`${label} size`}
          value={row.value}
          onValueChange={(value) => onChange({ ...row, value })}
          placeholder="1kb"
          autoComplete="off"
          spellCheck={false}
          className={compactValueInput}
        />
        {row.mode === "range" ? (
          <>
            <span className="shrink-0 text-[11px] text-cream-faint">to</span>
            <Input
              type="text"
              aria-label={`${label} maximum size`}
              value={row.value2}
              onValueChange={(value2) => onChange({ ...row, value2 })}
              placeholder="16kb"
              autoComplete="off"
              spellCheck={false}
              className={compactValueInput}
            />
          </>
        ) : null}
      </div>
    );
  } else {
    valueControl = (
      <Input
        type="text"
        aria-label={`${label} value`}
        value={row.value}
        onValueChange={(value) => onChange({ ...row, value })}
        placeholder={meta.placeholder}
        autoComplete="off"
        spellCheck={false}
        className={cn(compactInput, "min-w-[96px] flex-1 basis-[110px]")}
      />
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-line bg-surface-2/60 p-1.5">
      <button
        type="button"
        aria-pressed={row.negate}
        aria-label={`Negate condition ${index + 1}`}
        title={
          row.negate ? "Negated — matching packets are excluded" : "Negate this condition (NOT)"
        }
        onClick={() => onChange({ ...row, negate: !row.negate })}
        className={cn(
          "inline-flex h-8 shrink-0 items-center rounded-md border px-2 font-mono text-[10px] font-semibold tracking-[0.06em] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-cheese/50",
          row.negate
            ? "border-amber-400/50 bg-amber-400/15 text-amber-200"
            : "border-line bg-ink/40 text-cream-faint hover:border-line-strong hover:text-cream",
        )}
      >
        NOT
      </button>

      <FilterSelect
        aria-label={`${label} field`}
        value={row.field}
        options={BUILDER_FIELD_OPTIONS}
        onChange={handleFieldChange}
        wrapperClassName="min-w-[122px] flex-1 basis-[128px]"
        className={compactSelect}
      />

      {meta.modes.length > 1 ? (
        <FilterSelect
          aria-label={`${label} match mode`}
          value={row.mode}
          options={meta.modes}
          onChange={(mode) => onChange({ ...row, mode })}
          wrapperClassName="shrink-0"
          className={compactSelect}
        />
      ) : (
        <span className="inline-flex h-8 shrink-0 items-center rounded-md border border-line/70 bg-ink/35 px-2 text-[11px] leading-none text-cream-faint">
          {meta.modes[0]?.label ?? "is"}
        </span>
      )}

      {valueControl}

      <IconButton
        label={`Remove condition ${index + 1}`}
        title="Remove condition"
        icon={<X className="size-3.5" aria-hidden="true" />}
        onClick={onRemove}
        tone="danger"
        size="md"
      />
    </div>
  );
}
