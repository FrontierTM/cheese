import { MAX_CODEC_CASES } from "@shared/codecs";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { IconButton } from "@/renderer/components/ui/actions/IconButton";
import { Checkbox } from "@/renderer/components/ui/forms/Checkbox";
import { Input } from "@/renderer/components/ui/forms/Input";
import { Label } from "@/renderer/components/ui/forms/Label";
import { Select } from "@/renderer/components/ui/forms/select/Select";
import type { CodecDraftCase, CodecDraftField } from "./codecDraft";
import type { CodecFieldEditorComponent } from "./codecFieldEditorTypes";
import {
  appendCase,
  buildSwitchOnOptions,
  removeCaseAt,
  replaceCaseAt,
  setSwitchDefault,
} from "./codecFieldOptions";

interface CodecFieldSwitchEditorProps {
  field: CodecDraftField;
  fieldLabel: string;
  depth: number;
  priorNames: readonly string[];
  idPrefix: string;
  onChange: (next: CodecDraftField) => void;
  FieldEditor: CodecFieldEditorComponent;
}

/** Switch field selector, case list, and optional default schema. */
export function CodecFieldSwitchEditor({
  field,
  fieldLabel,
  depth,
  priorNames,
  idPrefix,
  onChange,
  FieldEditor,
}: CodecFieldSwitchEditorProps) {
  const switchOnOptions = buildSwitchOnOptions(priorNames, field.on);
  const onSelectId = `${idPrefix}-on`;
  const defaultId = `${idPrefix}-default`;

  const updateCase = (index: number, next: CodecDraftCase) => {
    onChange(replaceCaseAt(field, index, next));
  };

  return (
    <div className="mt-2 flex flex-col gap-2.5 rounded-md border border-line/70 bg-ink/25 p-2">
      <div className="flex flex-wrap items-end gap-x-2 gap-y-1.5">
        <div className="flex w-[200px] flex-col gap-1">
          <Label htmlFor={onSelectId} className="text-[11px]">
            Switch on field
          </Label>
          <Select
            id={onSelectId}
            value={field.on}
            options={switchOnOptions}
            onChange={(on) => onChange({ ...field, on })}
            disabled={priorNames.length === 0}
            placeholder={
              priorNames.length === 0 ? "Add an earlier field first" : "Select earlier field"
            }
            className="h-8 font-mono text-[12px]"
            searchable={false}
          />
        </div>
        <p className="min-w-[180px] flex-1 pb-1.5 text-[10.5px] leading-snug text-cream-faint">
          Cases are keyed by the decoded value of an earlier sibling field.
        </p>
      </div>

      <div className="flex flex-col gap-1.5">
        <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-cream-faint">
          Cases
        </p>
        {field.cases.map((entry, index) => (
          <div
            key={entry.id}
            className="flex flex-wrap items-start gap-2 rounded-md border border-line/70 bg-surface-2/30 p-2"
          >
            <div className="flex w-[132px] flex-col gap-1">
              <Label
                htmlFor={`${idPrefix}-case-key-${index}`}
                className="text-[10.5px] text-cream-faint"
              >
                Case value
              </Label>
              <Input
                id={`${idPrefix}-case-key-${index}`}
                aria-label={`Case ${index + 1} lookup value for ${fieldLabel}`}
                value={entry.key}
                onValueChange={(key) => updateCase(index, { ...entry, key })}
                placeholder="e.g. 1"
                className="h-8 font-mono text-[12px]"
              />
            </div>
            <div className="min-w-[200px] flex-1">
              {entry.value ? (
                <FieldEditor
                  field={entry.value}
                  named={false}
                  depth={depth + 1}
                  priorNames={[]}
                  idPrefix={`${idPrefix}-case-${index}`}
                  roleLabel={`Case ${index + 1} value`}
                  onChange={(value) => updateCase(index, { ...entry, value })}
                />
              ) : null}
            </div>
            <IconButton
              label={`Remove case ${entry.key || index + 1} from ${fieldLabel}`}
              icon={<Trash2 className="size-3.5" aria-hidden="true" />}
              onClick={() => onChange(removeCaseAt(field, index))}
              disabled={field.cases.length <= 1}
              tone="danger"
            />
          </div>
        ))}
        <div className="flex items-center">
          <Button
            variant="outline"
            size="xs"
            icon={<Plus className="size-3" aria-hidden="true" />}
            onClick={() => onChange(appendCase(field))}
            disabled={field.cases.length >= MAX_CODEC_CASES}
          >
            Add case
          </Button>
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <Label
          htmlFor={defaultId}
          className="cursor-pointer justify-start gap-2 text-[11.5px] leading-none"
        >
          <Checkbox
            id={defaultId}
            checked={field.hasDefault}
            showFocusRing={false}
            onChange={(event) => onChange(setSwitchDefault(field, event.target.checked))}
          />
          Default case when no key matches
        </Label>
        {field.hasDefault && field.defaultField ? (
          <FieldEditor
            field={field.defaultField}
            named={false}
            depth={depth + 1}
            priorNames={[]}
            idPrefix={`${idPrefix}-default-value`}
            roleLabel="Default value"
            onChange={(defaultField) => onChange({ ...field, defaultField })}
          />
        ) : null}
      </div>
    </div>
  );
}
