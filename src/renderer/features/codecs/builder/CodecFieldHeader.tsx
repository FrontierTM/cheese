import type { CodecFieldType } from "@shared/codecs";
import { ArrowDown, ArrowUp, Trash2 } from "lucide-react";
import { IconButton } from "@/renderer/components/ui/actions/IconButton";
import { Input } from "@/renderer/components/ui/forms/Input";
import { Select } from "@/renderer/components/ui/forms/select/Select";
import { type CodecDraftField, fieldSupportsEndian } from "./codecDraft";
import {
  availableTypeOptions,
  changeFieldType,
  ENDIAN_OPTIONS,
  FIELD_TYPE_OPTIONS,
} from "./codecFieldOptions";

interface CodecFieldHeaderProps {
  field: CodecDraftField;
  named: boolean;
  depth: number;
  priorNames: readonly string[];
  idPrefix: string;
  badge?: string;
  roleLabel: string;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
  onRemove?: () => void;
  removeLabel?: string;
  onChange: (next: CodecDraftField) => void;
}

/** Field name/role, type/endian selectors, and reorder/remove actions. */
export function CodecFieldHeader({
  field,
  named,
  depth,
  priorNames,
  idPrefix,
  badge,
  roleLabel,
  canMoveUp,
  canMoveDown,
  onMoveUp,
  onMoveDown,
  onRemove,
  removeLabel,
  onChange,
}: CodecFieldHeaderProps) {
  const fieldLabel = named ? field.name.trim() || "unnamed field" : roleLabel;
  const typeOptions = availableTypeOptions(named, depth);
  if (!typeOptions.some((option) => option.value === field.type)) {
    const current = FIELD_TYPE_OPTIONS.find((option) => option.value === field.type);
    if (current) typeOptions.push(current);
  }

  const typeSelectId = `${idPrefix}-type`;
  const endianSelectId = `${idPrefix}-endian`;

  const handleTypeChange = (nextType: CodecFieldType) => {
    const next = changeFieldType(field, nextType, priorNames);
    if (next) onChange(next);
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      {named ? (
        <div className="flex min-w-[130px] flex-1 basis-[150px] items-center gap-1.5">
          {badge ? (
            <span className="shrink-0 font-mono text-[10px] tabular-nums text-cream-faint">
              {badge}
            </span>
          ) : null}
          <Input
            aria-label={`Field name for ${fieldLabel}`}
            value={field.name}
            onValueChange={(name) => onChange({ ...field, name })}
            placeholder="Field name"
            className="h-8 font-mono text-[12px]"
          />
        </div>
      ) : (
        <span className="min-w-0 flex-1 truncate text-[10px] font-medium uppercase tracking-[0.14em] text-cream-faint">
          {roleLabel}
        </span>
      )}

      <Select
        id={typeSelectId}
        value={field.type}
        options={typeOptions}
        onChange={handleTypeChange}
        aria-label={`${fieldLabel} field type`}
        className="h-8 w-[148px] font-mono text-[12px]"
        menuClassName="font-mono"
        searchable={typeOptions.length > 8}
        searchPlaceholder="Search field types…"
      />

      {fieldSupportsEndian(field.type) ? (
        <Select
          id={endianSelectId}
          value={field.endian}
          options={ENDIAN_OPTIONS}
          onChange={(endian) => onChange({ ...field, endian })}
          aria-label={`${fieldLabel} byte order`}
          title="Byte order"
          className="h-8 w-[124px] text-[12px]"
          searchable={false}
        />
      ) : null}

      {onRemove ? (
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          <IconButton
            label={`Move ${fieldLabel} up`}
            icon={<ArrowUp className="size-3.5" aria-hidden="true" />}
            onClick={onMoveUp}
            disabled={!canMoveUp}
          />
          <IconButton
            label={`Move ${fieldLabel} down`}
            icon={<ArrowDown className="size-3.5" aria-hidden="true" />}
            onClick={onMoveDown}
            disabled={!canMoveDown}
          />
          <IconButton
            label={removeLabel ?? `Remove ${fieldLabel}`}
            icon={<Trash2 className="size-3.5" aria-hidden="true" />}
            onClick={onRemove}
            tone="danger"
          />
        </div>
      ) : null}
    </div>
  );
}
