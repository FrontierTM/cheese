import type { FilterRule, FilterRuleInput } from "@shared/contracts/models";
import { type FilterRuleFieldErrors, validateFilterRule } from "@shared/filters/filters";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type Ref,
  type SyntheticEvent,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import type { CodeEditorHandle } from "@/renderer/components/ui/viewers/code/CodeEditor";
import {
  builderRowsToQuery,
  createBuilderRow,
  type FilterBuilderJoin,
  type FilterBuilderRow,
} from "@/renderer/lib/search/searchUi";
import { useAppStore } from "@/renderer/store/appStore";
import { analyzeEditorQuery } from "./editorQueryState";
import {
  builderFallbackNote,
  buildNewDraftState,
  buildRuleDraftState,
  convertQueryForBuilder,
  type EditorDraftState,
  type EditorMode,
  type FilterDraftPrefill,
  filterRuleToDraft,
  normalizeDraftForSave,
  type OpenNewMode,
} from "./filterDraft";
import { useFilterPreview } from "./useFilterPreview";

export interface FilterEditorHandle {
  /** Open a new draft. `mode: "query"` keeps the exact query text in the Query tab. */
  openNew: (prefill?: FilterDraftPrefill, options?: { mode?: OpenNewMode }) => void;
  /** Load a saved rule for editing (Builder tab when its query converts, else Query). */
  openRule: (rule: FilterRule) => void;
  close: () => void;
}

function computeInitialEditorState(): EditorDraftState {
  const { filters, filterDraftSeed } = useAppStore.getState();
  if (filterDraftSeed) return buildNewDraftState({ query: filterDraftSeed.query }, "query");
  const first = filters[0];
  if (first) return buildRuleDraftState(first);
  return { ...buildNewDraftState(), open: false };
}

/** Owns the filter editor draft, builder rows, validation, submit flow, and preview. */
export function useFilterEditorController({
  ref,
  onEditingIdChange,
}: {
  ref?: Ref<FilterEditorHandle>;
  onEditingIdChange: (id: string | null) => void;
}) {
  const filters = useAppStore((state) => state.filters);
  const packets = useAppStore((state) => state.packets);
  const captureGeneration = useAppStore((state) => state.captureGeneration);
  const saveFilter = useAppStore((state) => state.saveFilter);
  const pushToast = useAppStore((state) => state.pushToast);

  const [initial] = useState(computeInitialEditorState);
  const [open, setOpen] = useState(initial.open);
  const [editingId, setEditingId] = useState<string | null>(initial.editingId);
  const [draft, setDraft] = useState<FilterRuleInput>(initial.draft);
  const [mode, setMode] = useState<EditorMode>(initial.mode);
  const [rows, setRows] = useState<FilterBuilderRow[]>(initial.rows);
  const [join, setJoin] = useState<FilterBuilderJoin>(initial.join);
  const [builderNote, setBuilderNote] = useState<string | null>(initial.builderNote);
  const [fieldErrors, setFieldErrors] = useState<FilterRuleFieldErrors>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [editorSession, setEditorSession] = useState(0);
  const editorSessionRef = useRef(0);

  const cardRef = useRef<HTMLFormElement | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const queryTextareaRef = useRef<CodeEditorHandle | null>(null);
  const querySectionRef = useRef<HTMLDivElement | null>(null);
  const actionsSelectRef = useRef<HTMLButtonElement | null>(null);
  const builderTabRef = useRef<HTMLButtonElement | null>(null);
  const queryTabRef = useRef<HTMLButtonElement | null>(null);

  const queryState = useMemo(() => analyzeEditorQuery(draft.query), [draft.query]);

  const previewQuery = open && queryState.valid ? queryState.trimmed : "";
  const packetCount = packets.length;
  const { preview, previewSummary, resetPreview } = useFilterPreview({
    previewQuery,
    captureGeneration,
    editorSession,
    packets,
  });

  /* ---------------------------------------------------------------- */
  /* Parent sync                                                       */
  /* ---------------------------------------------------------------- */

  useEffect(() => {
    onEditingIdChange(open ? editingId : null);
  }, [open, editingId, onEditingIdChange]);

  // Close the editor when the rule being edited disappears (import replace, delete, …).
  useEffect(() => {
    if (editingId === null) return;
    if (filters.some((rule) => rule.id === editingId)) return;
    setOpen(false);
    setEditingId(null);
    setFieldErrors({});
    setSaveError(null);
    setBuilderNote(null);
  }, [filters, editingId]);

  /* ---------------------------------------------------------------- */
  /* Open / close                                                      */
  /* ---------------------------------------------------------------- */

  const applyState = useCallback(
    (next: EditorDraftState) => {
      editorSessionRef.current += 1;
      setEditorSession(editorSessionRef.current);
      setOpen(next.open);
      setEditingId(next.editingId);
      setDraft(next.draft);
      setMode(next.mode);
      setRows(next.rows);
      setJoin(next.join);
      setBuilderNote(next.builderNote);
      setFieldErrors({});
      setSaveError(null);
      resetPreview();
    },
    [resetPreview],
  );

  const revealEditor = useCallback(() => {
    const card = cardRef.current;
    if (!card) return;
    card.scrollTo({ top: 0 });
    const rect = card.getBoundingClientRect();
    const inView = rect.top < window.innerHeight - 96 && rect.bottom > 96;
    if (inView) return;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    card.scrollIntoView({ block: "start", behavior: reduceMotion ? "auto" : "smooth" });
  }, []);

  const openNew = useCallback(
    (prefill?: FilterDraftPrefill, options?: { mode?: OpenNewMode }) => {
      applyState(buildNewDraftState(prefill ?? {}, options?.mode ?? "auto"));
      window.requestAnimationFrame(() => {
        revealEditor();
        nameInputRef.current?.focus({ preventScroll: true });
      });
    },
    [applyState, revealEditor],
  );

  const openRule = useCallback(
    (rule: FilterRule) => {
      applyState(buildRuleDraftState(rule));
      window.requestAnimationFrame(() => {
        revealEditor();
      });
    },
    [applyState, revealEditor],
  );

  const closeEditor = useCallback(() => {
    editorSessionRef.current += 1;
    setEditorSession(editorSessionRef.current);
    setOpen(false);
    setEditingId(null);
    setFieldErrors({});
    setSaveError(null);
    setBuilderNote(null);
    resetPreview();
  }, [resetPreview]);

  useImperativeHandle(ref, () => ({ openNew, openRule, close: closeEditor }), [
    openNew,
    openRule,
    closeEditor,
  ]);

  /* ---------------------------------------------------------------- */
  /* Draft editing                                                     */
  /* ---------------------------------------------------------------- */

  const clearErrors = (fields: Array<keyof FilterRuleFieldErrors>) => {
    setFieldErrors((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const field of fields) {
        if (next[field]) {
          delete next[field];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  };

  const clearSaveError = () => {
    setSaveError((prev) => (prev === null ? prev : null));
  };

  const updateIdentity = (
    patch: Partial<Pick<FilterRuleInput, "name" | "description" | "color">>,
    errorField: keyof FilterRuleFieldErrors,
  ) => {
    setDraft((prev) => ({ ...prev, ...patch }));
    clearErrors([errorField]);
    clearSaveError();
  };

  const updateQueryText = (value: string) => {
    setDraft((prev) => ({ ...prev, query: value }));
    clearErrors(["query", "actions"]);
    clearSaveError();
  };

  const patchActions = (patch: Partial<FilterRuleInput["actions"]>) => {
    setDraft((prev) => ({ ...prev, actions: { ...prev.actions, ...patch } }));
    clearErrors(["actions"]);
    clearSaveError();
  };

  const applyBuilder = (nextRows: FilterBuilderRow[], nextJoin: FilterBuilderJoin) => {
    setRows(nextRows);
    setJoin(nextJoin);
    setDraft((prev) => ({ ...prev, query: builderRowsToQuery(nextRows, nextJoin) }));
    setBuilderNote(null);
    clearErrors(["query", "actions"]);
    clearSaveError();
  };

  const handleRowChange = (id: string, nextRow: FilterBuilderRow) => {
    applyBuilder(
      rows.map((row) => (row.id === id ? nextRow : row)),
      join,
    );
  };

  const handleRowRemove = (id: string) => {
    applyBuilder(
      rows.filter((row) => row.id !== id),
      join,
    );
  };

  const handleAddRow = () => {
    applyBuilder([...rows, createBuilderRow("text")], join);
  };

  const handleJoinChange = (nextJoin: FilterBuilderJoin) => {
    applyBuilder(rows, nextJoin);
  };

  /** Returns the tab that ends up active (stays on Query when conversion fails). */
  const selectMode = (next: EditorMode): EditorMode => {
    if (next === mode) return mode;
    if (next === "query") {
      setMode("query");
      setBuilderNote(null);
      return "query";
    }
    if (!draft.query.trim()) {
      setRows([createBuilderRow("text")]);
      setJoin("all");
      setMode("builder");
      setBuilderNote(null);
      return "builder";
    }
    const converted = convertQueryForBuilder(draft.query);
    if (!converted) {
      setBuilderNote(builderFallbackNote(draft.query));
      return "query";
    }
    setRows(converted.rows);
    setJoin(converted.join);
    setMode("builder");
    setBuilderNote(null);
    return "builder";
  };

  const handleTabKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, tab: EditorMode) => {
    if (
      event.key !== "ArrowLeft" &&
      event.key !== "ArrowRight" &&
      event.key !== "Home" &&
      event.key !== "End"
    ) {
      return;
    }
    event.preventDefault();
    let next: EditorMode;
    if (event.key === "Home") next = "builder";
    else if (event.key === "End") next = "query";
    else next = tab === "builder" ? "query" : "builder";
    const active = selectMode(next);
    (active === "builder" ? builderTabRef : queryTabRef).current?.focus();
  };

  /* ---------------------------------------------------------------- */
  /* Submit                                                            */
  /* ---------------------------------------------------------------- */

  const focusFirstInvalid = (errors: FilterRuleFieldErrors) => {
    if (errors.name) {
      nameInputRef.current?.focus();
      return;
    }
    if (errors.query) {
      if (mode === "query") {
        queryTextareaRef.current?.focus();
      } else {
        querySectionRef.current
          ?.querySelector<HTMLElement>("input, [data-select-trigger], textarea")
          ?.focus();
      }
      return;
    }
    if (errors.actions) actionsSelectRef.current?.focus();
  };

  const handleSubmit = async (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving || !open) return;

    const latestFilters = useAppStore.getState().filters;
    const currentRule =
      editingId === null ? undefined : latestFilters.find((rule) => rule.id === editingId);
    // The editor never changes `enabled`; keep toggles made from the rule list or hot reload.
    const input = normalizeDraftForSave({
      ...draft,
      enabled: currentRule?.enabled ?? draft.enabled,
    });
    const errors = validateFilterRule(input, latestFilters, editingId ?? undefined);
    setFieldErrors(errors);
    setSaveError(null);
    if (Object.keys(errors).length > 0) {
      focusFirstInvalid(errors);
      return;
    }

    const session = editorSessionRef.current;
    const wasNew = editingId === null;
    setSaving(true);
    const result = await saveFilter(editingId, input);
    setSaving(false);

    if (session !== editorSessionRef.current) {
      if (result.ok) {
        pushToast({
          kind: "success",
          title: wasNew ? "Filter created" : "Filter saved",
          description: result.data.filter.name,
        });
      } else {
        pushToast({
          kind: "error",
          title: "Couldn't save filter",
          description: result.error.message,
        });
      }
      return;
    }

    if (result.ok) {
      const saved = result.data.filter;
      setEditingId(saved.id);
      setDraft(filterRuleToDraft(saved));
      setFieldErrors({});
      setSaveError(null);
      pushToast({
        kind: "success",
        title: wasNew ? "Filter created" : "Filter saved",
        description: saved.name,
      });
      return;
    }
    setSaveError(result.error.message);
    pushToast({
      kind: "error",
      title: "Couldn't save filter",
      description: result.error.message,
    });
  };

  return {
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
  };
}
