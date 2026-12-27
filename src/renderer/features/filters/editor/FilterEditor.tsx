import { CircleAlert, ListFilter, Plus, Save, X } from "lucide-react";
import type { Ref } from "react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { IconButton } from "@/renderer/components/ui/actions/IconButton";
import { CARD_HEADER } from "@/renderer/features/filters/FiltersControls";
import { STATS_CARD } from "@/renderer/features/monitor/stats/StatsUi";
import { filterColorMeta } from "@/renderer/lib/filters/filtersUi";
import { cn } from "@/renderer/lib/ui/cn";
import { FilterEditorQuerySection } from "./FilterEditorQuery";
import { FilterActionsSection, FilterBasicsSection } from "./FilterEditorSections";
import { type FilterEditorHandle, useFilterEditorController } from "./useFilterEditorController";

export type { FilterEditorHandle } from "./useFilterEditorController";

export interface FilterEditorProps {
  ref?: Ref<FilterEditorHandle>;
  /** Mirrors the rule currently loaded in the editor (null for a new draft or closed). */
  onEditingIdChange: (id: string | null) => void;
}

/**
 * Filter create/edit card. Rendering is split into focused sections; the
 * controller hook owns draft state, validation, submit, and preview.
 */
export function FilterEditor({ ref, onEditingIdChange }: FilterEditorProps) {
  const {
    open,
    editingId,
    draft,
    mode,
    rows,
    join,
    builderNote,
    fieldErrors,
    saveError,
    saving,
    cardRef,
    nameInputRef,
    queryTextareaRef,
    querySectionRef,
    actionsSelectRef,
    builderTabRef,
    queryTabRef,
    queryState,
    previewQuery,
    packetCount,
    preview,
    previewSummary,
    openNew,
    closeEditor,
    updateIdentity,
    updateQueryText,
    patchActions,
    handleRowChange,
    handleRowRemove,
    handleAddRow,
    handleJoinChange,
    selectMode,
    handleTabKeyDown,
    handleSubmit,
  } = useFilterEditorController({ ref, onEditingIdChange });
  /* ---------------------------------------------------------------- */
  /* Render                                                            */
  /* ---------------------------------------------------------------- */

  if (!open) {
    return (
      <section
        aria-label="Filter editor"
        className={cn(
          STATS_CARD,
          "flex flex-col items-center justify-center px-6 py-10 text-center xl:sticky xl:top-3",
        )}
      >
        <span
          className="inline-flex size-11 items-center justify-center rounded-lg border border-line-strong/70 bg-surface-2 text-cheese-soft"
          aria-hidden="true"
        >
          <ListFilter className="size-5" />
        </span>
        <h3 className="mt-3 text-[14px] font-semibold tracking-[-0.01em] text-cream">
          Select a filter to edit
        </h3>
        <p className="mt-1 max-w-[300px] text-[12px] leading-relaxed text-cream-dim">
          Pick a saved filter on the left to adjust its query and actions, or create a new one from
          scratch.
        </p>
        <Button
          variant="primary"
          size="sm"
          icon={<Plus className="size-3.5" aria-hidden="true" />}
          onClick={() => openNew()}
          className="mt-4"
        >
          New filter
        </Button>
      </section>
    );
  }

  const colorMeta = filterColorMeta(draft.color);
  const nameError = fieldErrors.name;
  const descriptionError = fieldErrors.description;
  const queryFieldError = fieldErrors.query;
  const actionsError = fieldErrors.actions;
  const diagnostic = queryState.diagnostic;

  let diagnosticTone: "muted" | "error" | "warn" | "ok" = "muted";
  let diagnosticMessage = "Enter a query to enable this filter.";
  if (queryFieldError) {
    diagnosticTone = "error";
    diagnosticMessage = queryFieldError;
  } else if (queryState.trimmed) {
    if (queryState.blocked && diagnostic) {
      diagnosticTone = diagnostic.kind === "error" ? "error" : "warn";
      diagnosticMessage = diagnostic.message;
    } else if (!queryState.valid) {
      diagnosticTone = "error";
      diagnosticMessage = diagnostic?.message ?? "Enter a query for this filter.";
    } else if (diagnostic) {
      diagnosticTone = "warn";
      diagnosticMessage = diagnostic.message;
    } else {
      diagnosticTone = "ok";
      diagnosticMessage = "Query looks good";
    }
  }

  return (
    <form
      ref={cardRef}
      onSubmit={(event) => void handleSubmit(event)}
      noValidate
      aria-label={editingId ? "Edit filter" : "New filter"}
      className={cn(
        STATS_CARD,
        "xl:sticky xl:top-3 xl:max-h-[calc(100vh-5.5rem)] xl:overflow-y-auto",
      )}
    >
      <div className={cn(CARD_HEADER, "items-start")}>
        <div className="min-w-0">
          <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.16em] text-cream-faint">
            {editingId ? "Edit filter" : "New filter"}
          </p>
          <div className="mt-1.5 flex min-w-0 items-center gap-2">
            <span
              aria-hidden="true"
              className={cn("size-2 shrink-0 rounded-full", colorMeta.dot)}
            />
            <h3
              className="min-w-0 truncate text-[15px] font-semibold tracking-[-0.015em] text-cream"
              title={draft.name.trim() || undefined}
            >
              {draft.name.trim() || "Untitled filter"}
            </h3>
          </div>
        </div>
        <IconButton
          label="Close filter editor"
          title="Close editor"
          icon={<X className="size-4" aria-hidden="true" />}
          onClick={closeEditor}
          disabled={saving}
          size="md"
          className="-mr-1"
        />
      </div>

      <div className="flex flex-col gap-4 p-4">
        <FilterBasicsSection
          draft={draft}
          colorMeta={colorMeta}
          nameError={nameError}
          descriptionError={descriptionError}
          colorError={fieldErrors.color}
          nameInputRef={nameInputRef}
          onIdentityChange={updateIdentity}
        />

        <FilterEditorQuerySection
          mode={mode}
          rows={rows}
          join={join}
          builderNote={builderNote}
          draftQuery={draft.query}
          queryFieldError={queryFieldError}
          queryState={queryState}
          diagnosticTone={diagnosticTone}
          diagnosticMessage={diagnosticMessage}
          packetCount={packetCount}
          preview={preview}
          previewSummary={previewSummary}
          previewQuery={previewQuery}
          sectionRef={querySectionRef}
          builderTabRef={builderTabRef}
          queryTabRef={queryTabRef}
          queryTextareaRef={queryTextareaRef}
          onSelectMode={selectMode}
          onTabKeyDown={handleTabKeyDown}
          onRowChange={handleRowChange}
          onRowRemove={handleRowRemove}
          onAddRow={handleAddRow}
          onJoinChange={handleJoinChange}
          onQueryChange={updateQueryText}
        />

        <FilterActionsSection
          actions={draft.actions}
          colorLabel={colorMeta.label}
          actionsError={actionsError}
          queryState={queryState}
          actionsSelectRef={actionsSelectRef}
          onPatchActions={patchActions}
        />

        {saveError ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-md border border-rose-500/30 bg-rose-500/[0.08] px-3 py-2.5 text-[12px] leading-snug text-rose-200"
          >
            <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden="true" />
            <span className="min-w-0 break-words">{saveError}</span>
          </div>
        ) : null}
      </div>

      {/* Footer */}
      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line/80 bg-surface/95 px-4 py-3 backdrop-blur-sm xl:sticky xl:bottom-0">
        <Button variant="outline" size="sm" onClick={closeEditor} disabled={saving}>
          Cancel
        </Button>
        <Button
          type="submit"
          variant="primary"
          size="sm"
          loading={saving}
          icon={<Save className="size-3.5" aria-hidden="true" />}
          className="min-w-[132px]"
        >
          {saving ? "Saving…" : editingId ? "Save changes" : "Create filter"}
        </Button>
      </div>
    </form>
  );
}
