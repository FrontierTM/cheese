import {
  MAX_SCRIPT_DESCRIPTION_LENGTH,
  MAX_SCRIPT_NAME_LENGTH,
  MAX_SCRIPT_SOURCE_LENGTH,
  type ScriptRecord,
  type ScriptRuntimeStatus,
} from "@shared/scripts";
import { Save, Trash2, TriangleAlert } from "lucide-react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { Field } from "@/renderer/components/ui/forms/Field";
import { Input } from "@/renderer/components/ui/forms/Input";
import { Switch } from "@/renderer/components/ui/forms/Switch";
import { CARD_HEADER_CLASS, CARD_TITLE_CLASS } from "@/renderer/components/ui/layout/Card";
import { CodeEditor } from "@/renderer/components/ui/viewers/code/CodeEditor";
import { STATS_CARD } from "@/renderer/features/monitor/stats/StatsUi";
import { type ScriptDraft, scriptLineCount, statusMetaFor } from "@/renderer/lib/scripts/scriptsUi";
import { cn } from "@/renderer/lib/ui/cn";

export interface ScriptEditorCardProps {
  draft: ScriptDraft;
  record: ScriptRecord | null;
  status: ScriptRuntimeStatus | undefined;
  dirty: boolean;
  saving: boolean;
  deleting: boolean;
  saveError: string | null;
  onChange: (patch: Partial<ScriptDraft>) => void;
  onSave: () => void;
  onDelete: () => void;
}

/** Form editor for one script draft (new or existing). */
export function ScriptEditorCard({
  draft,
  record,
  status,
  dirty,
  saving,
  deleting,
  saveError,
  onChange,
  onSave,
  onDelete,
}: ScriptEditorCardProps) {
  const meta = record
    ? statusMetaFor(status, draft.enabled)
    : { label: "Draft", chip: "border-line-strong bg-surface-3 text-cream-dim" };
  const runtimeError = record?.enabled && status?.state === "error" ? status.lastError : null;

  // CodeMirror bubbles unhandled keydowns through EditorView.domEventHandlers.
  const handleSourceKeyDown = (event: KeyboardEvent) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      if (dirty && !saving) onSave();
    }
  };

  return (
    <section
      aria-label={draft.id ? "Edit script" : "New script"}
      className={cn(STATS_CARD, "flex min-w-0 flex-col")}
    >
      <div className={CARD_HEADER_CLASS}>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h3 className={CARD_TITLE_CLASS}>{draft.id ? "Edit script" : "New script"}</h3>
            <span
              className={cn(
                "inline-flex shrink-0 items-center rounded border px-1.5 py-0.5 text-micro font-medium leading-none",
                meta.chip,
              )}
            >
              {meta.label}
            </span>
            {dirty ? (
              <span className="inline-flex shrink-0 items-center rounded border border-amber-400/30 bg-amber-400/10 px-1.5 py-0.5 text-micro font-medium leading-none text-amber-200">
                Unsaved changes
              </span>
            ) : null}
          </div>
          <p className="mt-1 font-minecraft text-label leading-snug text-cream-faint">
            {draft.id
              ? "Saving compiles the source and reloads the running script."
              : "Saving stores the script in app data and loads it when enabled."}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2 self-start">
          {draft.id ? (
            <Button
              variant="rose"
              size="sm"
              icon={<Trash2 className="size-3.5" aria-hidden="true" />}
              loading={deleting}
              disabled={saving}
              onClick={onDelete}
            >
              Delete
            </Button>
          ) : null}
          <Button
            variant="primary"
            size="sm"
            icon={<Save className="size-3.5" aria-hidden="true" />}
            loading={saving}
            disabled={!dirty || deleting}
            onClick={onSave}
            title={dirty ? "Save script (Ctrl+S in the editor)" : "No changes to save"}
          >
            Save
          </Button>
        </div>
      </div>

      <form
        className="flex min-w-0 flex-col gap-4 p-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (dirty && !saving) onSave();
        }}
      >
        <div className="flex flex-wrap items-end gap-x-3 gap-y-3">
          <Field id="script-name" label="Name" className="min-w-[240px] flex-1">
            <Input
              id="script-name"
              value={draft.name}
              maxLength={MAX_SCRIPT_NAME_LENGTH}
              placeholder="Chat logger"
              autoComplete="off"
              spellCheck={false}
              onValueChange={(name) => onChange({ name })}
            />
          </Field>
          <div className="flex h-10 items-center gap-2.5">
            <Switch
              checked={draft.enabled}
              label="Enable script"
              onChange={(enabled) => onChange({ enabled })}
            />
            <span className="text-label font-medium text-cream-dim">Enabled</span>
          </div>
        </div>

        <Field id="script-description" label="Description" optional>
          <Input
            id="script-description"
            value={draft.description}
            maxLength={MAX_SCRIPT_DESCRIPTION_LENGTH}
            placeholder="What this script does"
            autoComplete="off"
            onValueChange={(description) => onChange({ description })}
          />
        </Field>

        <div className="flex min-w-0 flex-col gap-1.5">
          <div className="flex items-baseline justify-between gap-3">
            <label htmlFor="script-source" className="text-label font-medium text-cream-dim">
              Source
            </label>
            <span className="font-mono text-caption tabular-nums text-cream-faint">
              JavaScript · {scriptLineCount(draft.source)} lines ·{" "}
              {draft.source.length.toLocaleString("en-US")} /{" "}
              {MAX_SCRIPT_SOURCE_LENGTH.toLocaleString("en-US")} chars
            </span>
          </div>
          <CodeEditor
            id="script-source"
            language="javascript"
            value={draft.source}
            onValueChange={(source) => onChange({ source })}
            onKeyDown={handleSourceKeyDown}
            invalid={Boolean(saveError)}
            ariaLabel="Script source"
            showLineNumbers
            height="420px"
          />
        </div>

        {saveError ? (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-md border border-rose-400/30 bg-rose-500/[0.06] px-3 py-2.5 text-caption leading-relaxed text-rose-100"
          >
            <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-rose-300" aria-hidden="true" />
            <span className="min-w-0 break-words font-mono">{saveError}</span>
          </div>
        ) : runtimeError ? (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-md border border-rose-400/30 bg-rose-500/[0.06] px-3 py-2.5 text-caption leading-relaxed text-rose-100"
          >
            <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-rose-300" aria-hidden="true" />
            <div className="min-w-0">
              <p className="font-medium">Last runtime error</p>
              <p className="mt-0.5 break-words font-mono text-rose-200/90">{runtimeError}</p>
              <p className="mt-1 font-minecraft text-label text-rose-200/70">
                The script stays loaded but errored events leave packets unchanged. Save or toggle
                it to retry cleanly.
              </p>
            </div>
          </div>
        ) : (
          <p className="font-minecraft text-label leading-relaxed text-cream-faint">
            Node.js APIs are available. Keep packet decisions synchronous: drop or modify before the
            first await. Ctrl+S saves while the editor is focused.
          </p>
        )}
      </form>
    </section>
  );
}
