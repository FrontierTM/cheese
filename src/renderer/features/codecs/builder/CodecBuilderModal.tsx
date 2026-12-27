import {
  type CodecCatalogEntry,
  MAX_CODEC_FIELDS,
  MAX_CUSTOM_CODECS,
  readCodecDefinition,
} from "@shared/codecs";
import type { PacketDirection, ProtocolState } from "@shared/contracts/models";
import { CircleAlert, Plus, Save } from "lucide-react";
import { type SyntheticEvent, useMemo, useRef, useState } from "react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { Checkbox } from "@/renderer/components/ui/forms/Checkbox";
import { Field } from "@/renderer/components/ui/forms/Field";
import { Input } from "@/renderer/components/ui/forms/Input";
import { Label } from "@/renderer/components/ui/forms/Label";
import { Textarea } from "@/renderer/components/ui/forms/Textarea";
import { Modal } from "@/renderer/components/ui/overlays/Modal";
import { ModalHeader } from "@/renderer/components/ui/overlays/ModalHeader";
import { SECTION_TITLE } from "@/renderer/features/monitor/stats/StatsUi";
import { cn } from "@/renderer/lib/ui/cn";
import { useAppStore } from "@/renderer/store/appStore";
import { CodecFieldListEditor } from "./CodecFieldEditor";
import {
  CODEC_DIRECTION_OPTIONS,
  CODEC_STATE_OPTIONS,
  type CodecDraft,
  countDraftFields,
  createEmptyCodecDraft,
  draftFromCodec,
  draftToDefinition,
  draftToManifestJson,
  toggleOrderedValue,
} from "./codecDraft";

const STATE_VALUES = CODEC_STATE_OPTIONS.map((option) => option.value);
const DIRECTION_VALUES = CODEC_DIRECTION_OPTIONS.map((option) => option.value);

export interface CodecBuilderModalProps {
  /** Existing custom codec to edit, or `null` to create a new one. */
  codec: CodecCatalogEntry | null;
  onClose: () => void;
  onSaved: (result: { codec: CodecCatalogEntry; created: boolean }) => void;
}

/** Form-based builder for creating and editing declarative custom payload codecs. */
export function CodecBuilderModal({ codec, onClose, onSaved }: CodecBuilderModalProps) {
  const saveCodec = useAppStore((state) => state.saveCodec);

  const [draft, setDraft] = useState<CodecDraft>(() =>
    codec ? draftFromCodec(codec) : createEmptyCodecDraft(),
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const nameInputRef = useRef<HTMLInputElement | null>(null);

  const isEditing = codec !== null;
  const manifestPreview = useMemo(() => draftToManifestJson(draft), [draft]);
  const totalFields = useMemo(() => countDraftFields(draft.fields), [draft.fields]);
  const titleId = "codec-builder-title";
  const descriptionId = "codec-builder-modal-description";

  const patchDraft = (patch: Partial<CodecDraft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    if (error) setError(null);
  };

  const requestClose = () => {
    if (saving) return;
    onClose();
  };

  const handleSubmit = async (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;

    const parsed = readCodecDefinition(draftToDefinition(draft));
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }

    setError(null);
    setSaving(true);
    const result = await saveCodec(parsed.codec, codec?.id ?? null);
    setSaving(false);
    if (!result.ok) {
      setError(result.error.message);
      return;
    }
    onSaved({ codec: result.data.codec, created: !isEditing });
  };

  return (
    <Modal
      open
      onClose={requestClose}
      labelledBy={titleId}
      describedBy={descriptionId}
      initialFocusRef={nameInputRef}
      layer="base"
      className="max-w-[880px]"
    >
      <form
        onSubmit={handleSubmit}
        noValidate
        className="relative flex max-h-[calc(100vh-2rem)] flex-col overflow-hidden"
      >
        <ModalHeader
          eyebrow="Codecs"
          title={isEditing ? "Edit codec" : "New codec"}
          titleId={titleId}
          description={
            <>
              Describe the payload fields for one or more channels. Codecs are declarative schemas —
              no code runs, and nothing is saved until you choose{" "}
              {isEditing ? "Save changes" : "Create codec"}.
            </>
          }
          descriptionId={descriptionId}
          closeLabel="Close codec builder"
          onClose={requestClose}
          closeDisabled={saving}
        />

        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-4 sm:px-6 sm:py-5">
          <section aria-label="Codec details" className="flex flex-col gap-3">
            <h3 className={SECTION_TITLE}>Codec details</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field id="codec-builder-name" label="Name">
                <Input
                  ref={nameInputRef}
                  id="codec-builder-name"
                  value={draft.name}
                  onValueChange={(name) => patchDraft({ name })}
                  placeholder="My mod status"
                  autoComplete="off"
                />
              </Field>
              <Field
                id="codec-builder-id"
                label="Codec ID"
                hint="Letters, numbers, _, ., :, or -. IDs starting with builtin: are reserved."
              >
                <Input
                  id="codec-builder-id"
                  value={draft.id}
                  onValueChange={(id) => patchDraft({ id })}
                  placeholder="mymod:status"
                  autoComplete="off"
                  spellCheck={false}
                  className="font-mono text-[12.5px]"
                  aria-describedby="codec-builder-id-hint"
                />
              </Field>
              <Field
                id="codec-builder-description"
                label="Description"
                optional
                className="sm:col-span-2"
              >
                <Textarea
                  id="codec-builder-description"
                  value={draft.description}
                  onValueChange={(description) => patchDraft({ description })}
                  rows={2}
                  placeholder="What this payload carries"
                  className="min-h-[58px]"
                />
              </Field>
              <Field
                id="codec-builder-channels"
                label="Channels"
                hint="Channel identifiers separated by commas or new lines."
                className="sm:col-span-2"
              >
                <Input
                  id="codec-builder-channels"
                  value={draft.channelsText}
                  onValueChange={(channelsText) => patchDraft({ channelsText })}
                  placeholder="mymod:status, mymod:events"
                  autoComplete="off"
                  spellCheck={false}
                  className="font-mono text-[12.5px]"
                  aria-describedby="codec-builder-channels-hint"
                />
              </Field>
              <Field
                id="codec-builder-versions"
                label="Minecraft versions"
                optional
                hint="Version patterns with * and ? wildcards. Leave empty for all versions."
                className="sm:col-span-2"
              >
                <Input
                  id="codec-builder-versions"
                  value={draft.versionsText}
                  onValueChange={(versionsText) => patchDraft({ versionsText })}
                  placeholder="1.20.*, 1.21.*"
                  autoComplete="off"
                  spellCheck={false}
                  className="font-mono text-[12.5px]"
                  aria-describedby="codec-builder-versions-hint"
                />
              </Field>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <fieldset className="min-w-0 rounded-lg border border-line bg-surface-2/25 p-3">
                <legend className="flex items-center gap-1.5 px-1 text-[12px] font-medium leading-none text-cream-dim">
                  Protocol states
                  <span className="rounded-[3px] border border-line bg-surface-2 px-1 py-px text-[9px] font-medium uppercase tracking-[0.12em] text-cream-faint">
                    Optional
                  </span>
                </legend>
                <div className="flex flex-wrap gap-1.5">
                  {CODEC_STATE_OPTIONS.map((option) => {
                    const active = draft.states.includes(option.value);
                    const inputId = `codec-builder-state-${option.value}`;
                    return (
                      <Label
                        key={option.value}
                        htmlFor={inputId}
                        className={cn(
                          "cursor-pointer gap-1.5 rounded-md border px-2 py-1.5 text-[11.5px] leading-none transition-colors focus-within:ring-2 focus-within:ring-cheese/50",
                          active
                            ? "border-cheese/50 bg-cheese/[0.08] text-cream"
                            : "border-line bg-surface-2/50 text-cream-dim hover:border-line-strong hover:bg-surface-2",
                        )}
                      >
                        <Checkbox
                          id={inputId}
                          checked={active}
                          showFocusRing={false}
                          onChange={() =>
                            patchDraft({
                              states: toggleOrderedValue<ProtocolState>(
                                draft.states,
                                option.value,
                                STATE_VALUES,
                              ),
                            })
                          }
                        />
                        {option.label}
                      </Label>
                    );
                  })}
                </div>
                <p className="mt-2 text-[11px] leading-snug text-cream-faint">
                  Leave all unchecked to match every protocol state.
                </p>
              </fieldset>

              <fieldset className="min-w-0 rounded-lg border border-line bg-surface-2/25 p-3">
                <legend className="flex items-center gap-1.5 px-1 text-[12px] font-medium leading-none text-cream-dim">
                  Directions
                  <span className="rounded-[3px] border border-line bg-surface-2 px-1 py-px text-[9px] font-medium uppercase tracking-[0.12em] text-cream-faint">
                    Optional
                  </span>
                </legend>
                <div className="flex flex-wrap gap-1.5">
                  {CODEC_DIRECTION_OPTIONS.map((option) => {
                    const active = draft.directions.includes(option.value);
                    const inputId = `codec-builder-direction-${option.value}`;
                    return (
                      <Label
                        key={option.value}
                        htmlFor={inputId}
                        className={cn(
                          "cursor-pointer items-start gap-1.5 rounded-md border px-2 py-1.5 text-[11.5px] leading-none transition-colors focus-within:ring-2 focus-within:ring-cheese/50",
                          active
                            ? "border-cheese/50 bg-cheese/[0.08] text-cream"
                            : "border-line bg-surface-2/50 text-cream-dim hover:border-line-strong hover:bg-surface-2",
                        )}
                      >
                        <Checkbox
                          id={inputId}
                          checked={active}
                          showFocusRing={false}
                          indicatorClassName="mt-px"
                          onChange={() =>
                            patchDraft({
                              directions: toggleOrderedValue<PacketDirection>(
                                draft.directions,
                                option.value,
                                DIRECTION_VALUES,
                              ),
                            })
                          }
                        />
                        <span className="flex flex-col gap-0.5">
                          <span>{option.label}</span>
                          <span className="text-[10px] font-normal text-cream-faint">
                            {option.description}
                          </span>
                        </span>
                      </Label>
                    );
                  })}
                </div>
                <p className="mt-2 text-[11px] leading-snug text-cream-faint">
                  Leave both unchecked to match both directions.
                </p>
              </fieldset>
            </div>
          </section>

          <section aria-label="Payload fields" className="flex flex-col gap-2.5">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div className="min-w-0">
                <h3 className={SECTION_TITLE}>Payload fields</h3>
                <p className="mt-0.5 text-[11.5px] leading-snug text-cream-faint">
                  Decoded in order from the first byte to the last. Structs, arrays, optionals, and
                  switches nest up to 6 levels.
                </p>
              </div>
              <span className="inline-flex h-6 shrink-0 items-center rounded-full border border-line bg-surface-2 px-2 font-mono text-[10.5px] tabular-nums text-cream-dim">
                {totalFields} of {MAX_CODEC_FIELDS} fields
              </span>
            </div>
            <CodecFieldListEditor
              fields={draft.fields}
              onChange={(fields) => patchDraft({ fields })}
              depth={1}
              idPrefix="codec-builder-field"
              addLabel="Add field"
              emptyMessage="A codec needs at least one field. Add one to start decoding bytes."
            />
          </section>

          <details className="rounded-lg border border-line bg-surface-2/25">
            <summary className="cursor-pointer select-none rounded-lg px-3 py-2 text-[11.5px] font-medium text-cream-dim outline-none transition-colors hover:text-cream focus-visible:ring-2 focus-visible:ring-cheese/50">
              Manifest preview
            </summary>
            <pre className="max-h-[220px] overflow-auto border-t border-line/80 bg-ink/55 p-3 font-mono text-[10.5px] leading-relaxed text-cream-dim">
              {manifestPreview}
            </pre>
          </details>
        </div>

        <div className="flex flex-col gap-2 border-t border-line/80 bg-surface-2/20 px-5 py-4 sm:px-6">
          {error ? (
            <p
              id="codec-builder-error"
              role="alert"
              className="flex items-start gap-1.5 text-[11.5px] leading-snug text-rose-300"
            >
              <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden="true" />
              <span className="min-w-0 break-words">{error}</span>
            </p>
          ) : null}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[10.5px] leading-snug text-cream-faint">
              {isEditing ? (
                `Enabled state is kept when saving. Limit: ${MAX_CUSTOM_CODECS} custom codecs.`
              ) : (
                <>New codecs start enabled. Limit: {MAX_CUSTOM_CODECS} custom codecs.</>
              )}
            </p>
            <div className="flex items-center justify-end gap-2">
              <Button variant="outline" size="sm" onClick={requestClose} disabled={saving}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="sm"
                loading={saving}
                icon={
                  isEditing ? (
                    <Save className="size-3.5" aria-hidden="true" />
                  ) : (
                    <Plus className="size-3.5" aria-hidden="true" />
                  )
                }
                className="min-w-[138px]"
              >
                {saving ? "Saving…" : isEditing ? "Save changes" : "Create codec"}
              </Button>
            </div>
          </div>
        </div>
      </form>
    </Modal>
  );
}
