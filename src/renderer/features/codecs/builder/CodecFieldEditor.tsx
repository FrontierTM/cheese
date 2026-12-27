import { MAX_CODEC_FIELDS } from "@shared/codecs";
import { Plus } from "lucide-react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { Input } from "@/renderer/components/ui/forms/Input";
import { Label } from "@/renderer/components/ui/forms/Label";
import { cn } from "@/renderer/lib/ui/cn";
import { CodecFieldHeader } from "./CodecFieldHeader";
import { CodecFieldSwitchEditor } from "./CodecFieldSwitchEditor";
import { type CodecDraftField, createDraftField, priorSiblingNames } from "./codecDraft";
import type { CodecFieldEditorProps } from "./codecFieldEditorTypes";
import { COUNT_HINT, moveItem, nextFieldName } from "./codecFieldOptions";

export interface CodecFieldListEditorProps {
  fields: readonly CodecDraftField[];
  onChange: (fields: CodecDraftField[]) => void;
  depth: number;
  idPrefix: string;
  addLabel: string;
  emptyMessage?: string;
}

/** Ordered list of named fields (top-level payload or struct members). */
export function CodecFieldListEditor({
  fields,
  onChange,
  depth,
  idPrefix,
  addLabel,
  emptyMessage = "No fields yet. Add at least one field.",
}: CodecFieldListEditorProps) {
  const priorNames = priorSiblingNames(fields);

  const addField = () => {
    if (fields.length >= MAX_CODEC_FIELDS) return;
    onChange([...fields, createDraftField("u8", nextFieldName(fields))]);
  };

  return (
    <div className="flex flex-col gap-2">
      {fields.length === 0 ? (
        <p className="rounded-md border border-dashed border-line px-3 py-3 text-center text-[11.5px] text-cream-faint">
          {emptyMessage}
        </p>
      ) : null}
      {fields.map((field, index) => {
        const label = field.name.trim() || `field ${index + 1}`;
        return (
          <CodecFieldEditor
            key={field.key}
            field={field}
            named
            depth={depth}
            priorNames={priorNames[index] ?? []}
            idPrefix={`${idPrefix}-${index}`}
            badge={depth === 1 ? `#${index + 1}` : undefined}
            canMoveUp={index > 0}
            canMoveDown={index < fields.length - 1}
            onMoveUp={() => onChange(moveItem(fields, index, index - 1))}
            onMoveDown={() => onChange(moveItem(fields, index, index + 1))}
            removeLabel={`Remove field ${label}`}
            onChange={(next) =>
              onChange(fields.map((entry, entryIndex) => (entryIndex === index ? next : entry)))
            }
            onRemove={() => onChange(fields.filter((_, entryIndex) => entryIndex !== index))}
          />
        );
      })}
      <div className="flex items-center">
        <Button
          variant="outline"
          size="xs"
          icon={<Plus className="size-3" aria-hidden="true" />}
          onClick={addField}
          disabled={fields.length >= MAX_CODEC_FIELDS}
        >
          {addLabel}
        </Button>
      </div>
    </div>
  );
}

function CodecFieldEditor({
  field,
  named,
  depth,
  priorNames,
  idPrefix,
  badge,
  roleLabel = "Value schema",
  canMoveUp = false,
  canMoveDown = false,
  onMoveUp,
  onMoveDown,
  onRemove,
  removeLabel,
  onChange,
}: CodecFieldEditorProps) {
  const fieldLabel = named ? field.name.trim() || "unnamed field" : roleLabel;
  const countInputId = `${idPrefix}-count`;

  return (
    <div
      className={cn(
        "rounded-lg border border-line bg-surface-2/35 p-2.5",
        !named && "border-line/80 bg-surface-2/25",
      )}
    >
      <CodecFieldHeader
        field={field}
        named={named}
        depth={depth}
        priorNames={priorNames}
        idPrefix={idPrefix}
        badge={badge}
        roleLabel={roleLabel}
        canMoveUp={canMoveUp}
        canMoveDown={canMoveDown}
        onMoveUp={onMoveUp}
        onMoveDown={onMoveDown}
        onRemove={onRemove}
        removeLabel={removeLabel}
        onChange={onChange}
      />

      {field.type === "bytes" || field.type === "array" ? (
        <div className="mt-2 flex flex-wrap items-end gap-x-2 gap-y-1.5">
          <div className="flex w-[168px] flex-col gap-1">
            <Label htmlFor={countInputId} className="text-[11px]">
              {field.type === "bytes" ? "Byte count" : "Item count"}
            </Label>
            <Input
              id={countInputId}
              value={field.count}
              onValueChange={(count) => onChange({ ...field, count })}
              placeholder={field.type === "bytes" ? "16 or varint" : "varint or 3"}
              className="h-8 font-mono text-[12px]"
            />
          </div>
          <p className="min-w-[180px] flex-1 pb-1.5 text-[10.5px] leading-snug text-cream-faint">
            {COUNT_HINT}
          </p>
        </div>
      ) : null}

      {field.type === "array" ? (
        <div className="mt-2 rounded-md border border-line/70 bg-ink/25 p-2">
          <p className="mb-1.5 text-[10px] font-medium uppercase tracking-[0.14em] text-cream-faint">
            Array item schema
          </p>
          {field.of ? (
            <CodecFieldEditor
              field={field.of}
              named={false}
              depth={depth + 1}
              priorNames={[]}
              idPrefix={`${idPrefix}-item`}
              roleLabel="Array item"
              onChange={(of) => onChange({ ...field, of })}
            />
          ) : null}
        </div>
      ) : null}

      {field.type === "optional" ? (
        <div className="mt-2 rounded-md border border-line/70 bg-ink/25 p-2">
          <p className="mb-1.5 text-[10.5px] leading-snug text-cream-faint">
            A presence byte is read first; when non-zero, the value below is decoded.
          </p>
          {field.of ? (
            <CodecFieldEditor
              field={field.of}
              named={false}
              depth={depth + 1}
              priorNames={[]}
              idPrefix={`${idPrefix}-optional`}
              roleLabel="Optional value"
              onChange={(of) => onChange({ ...field, of })}
            />
          ) : null}
        </div>
      ) : null}

      {field.type === "struct" ? (
        <div className="mt-2 rounded-md border border-line/70 bg-ink/25 p-2">
          <p className="mb-1.5 text-[10px] font-medium uppercase tracking-[0.14em] text-cream-faint">
            Struct fields
          </p>
          <CodecFieldListEditor
            fields={field.fields}
            onChange={(fields) => onChange({ ...field, fields })}
            depth={depth + 1}
            idPrefix={`${idPrefix}-struct`}
            addLabel="Add struct field"
            emptyMessage="Add at least one named field to the struct."
          />
        </div>
      ) : null}

      {field.type === "switch" ? (
        <CodecFieldSwitchEditor
          field={field}
          fieldLabel={fieldLabel}
          depth={depth}
          priorNames={priorNames}
          idPrefix={idPrefix}
          onChange={onChange}
          FieldEditor={CodecFieldEditor}
        />
      ) : null}
    </div>
  );
}
