import {
  INTERCEPT_DIRECTIONS,
  INTERCEPT_STATES,
  type InterceptDirectionFilter,
  type InterceptStateFilter,
  MAX_INTERCEPT_DESCRIPTION_LENGTH,
  MAX_INTERCEPT_NAME_LENGTH,
} from "@shared/intercept";
import { Save, X } from "lucide-react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { IconButton } from "@/renderer/components/ui/actions/IconButton";
import { InlineError } from "@/renderer/components/ui/feedback/InlineError";
import { Field } from "@/renderer/components/ui/forms/Field";
import { Input } from "@/renderer/components/ui/forms/Input";
import { Switch } from "@/renderer/components/ui/forms/Switch";
import { Select } from "@/renderer/components/ui/forms/select/Select";
import {
  DIRECTION_FILTER_LABELS,
  type InterceptRuleDraft,
  STATE_FILTER_LABELS,
} from "@/renderer/lib/intercept/interceptUi";

const DIRECTION_OPTIONS = INTERCEPT_DIRECTIONS.map((direction) => ({
  value: direction,
  label: DIRECTION_FILTER_LABELS[direction],
}));

const STATE_OPTIONS = INTERCEPT_STATES.map((state) => ({
  value: state,
  label: STATE_FILTER_LABELS[state],
}));

export interface InterceptRuleFormProps {
  draft: InterceptRuleDraft;
  saving: boolean;
  dirty: boolean;
  error: string | null;
  onPatch: (patch: Partial<InterceptRuleDraft>) => void;
  onCancel: () => void;
  onSubmit: () => void;
}

/** Inline create/edit form for one intercept pause rule. */
export function InterceptRuleForm({
  draft,
  saving,
  dirty,
  error,
  onPatch,
  onCancel,
  onSubmit,
}: InterceptRuleFormProps) {
  return (
    <form
      aria-label={draft.id ? "Edit pause rule" : "New pause rule"}
      className="flex min-w-0 flex-col gap-3 border-b border-line bg-surface-2/60 p-4"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-label font-semibold text-cream">
          {draft.id ? "Edit pause rule" : "New pause rule"}
        </h4>
        <IconButton
          label="Close rule editor"
          title="Close rule editor"
          icon={<X className="size-3.5" aria-hidden="true" />}
          size="xs"
          disabled={saving}
          onClick={onCancel}
        />
      </div>

      <Field id="intercept-rule-name" label="Name">
        <Input
          id="intercept-rule-name"
          value={draft.name}
          maxLength={MAX_INTERCEPT_NAME_LENGTH}
          placeholder="Chat and commands"
          autoComplete="off"
          spellCheck={false}
          onValueChange={(name) => onPatch({ name })}
          className="h-9 px-2.5 text-body"
        />
      </Field>

      <div className="grid min-w-0 grid-cols-2 gap-2">
        <Field id="intercept-rule-direction" label="Direction">
          <Select<InterceptDirectionFilter>
            id="intercept-rule-direction"
            aria-label="Direction"
            value={draft.direction}
            options={DIRECTION_OPTIONS}
            onChange={(direction) => onPatch({ direction })}
            searchable={false}
            className="h-9 text-label"
          />
        </Field>
        <Field id="intercept-rule-state" label="State">
          <Select<InterceptStateFilter>
            id="intercept-rule-state"
            aria-label="State"
            value={draft.state}
            options={STATE_OPTIONS}
            onChange={(state) => onPatch({ state })}
            searchable={false}
            className="h-9 text-label"
          />
        </Field>
      </div>

      <Field
        id="intercept-rule-patterns"
        label="Packet patterns"
        hint="Comma or newline separated globs, case-insensitive. * matches anything; use * alone for every packet."
      >
        <Input
          id="intercept-rule-patterns"
          value={draft.patternsText}
          placeholder="*chat*, chat_command"
          autoComplete="off"
          spellCheck={false}
          onValueChange={(patternsText) => onPatch({ patternsText })}
          className="h-9 px-2.5 font-mono text-label"
        />
      </Field>

      <Field id="intercept-rule-description" label="Description" optional>
        <Input
          id="intercept-rule-description"
          value={draft.description}
          maxLength={MAX_INTERCEPT_DESCRIPTION_LENGTH}
          placeholder="What this rule pauses"
          autoComplete="off"
          onValueChange={(description) => onPatch({ description })}
          className="h-9 px-2.5 text-label"
        />
      </Field>

      <div className="flex items-center gap-2.5">
        <Switch
          checked={draft.enabled}
          label="Enable pause rule"
          onChange={(enabled) => onPatch({ enabled })}
        />
        <span className="text-label font-medium text-cream-dim">Enabled</span>
      </div>

      {error ? <InlineError message={error} /> : null}

      <div className="flex items-center justify-end gap-2">
        <Button variant="ghost" size="sm" disabled={saving} onClick={onCancel}>
          Cancel
        </Button>
        <Button
          type="submit"
          variant="primary"
          size="sm"
          icon={<Save className="size-3.5" aria-hidden="true" />}
          loading={saving}
          disabled={Boolean(draft.id) && !dirty}
        >
          {draft.id ? "Save rule" : "Create rule"}
        </Button>
      </div>
    </form>
  );
}
