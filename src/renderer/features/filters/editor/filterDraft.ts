import type {
  FilterActions,
  FilterColor,
  FilterRule,
  FilterRuleInput,
} from "@shared/contracts/models";
import {
  MAX_FILTER_NAME,
  normalizeFilterName,
  uniqueNameWithCopySuffix,
} from "@shared/filters/filters";
import { parseSearchQuery } from "@shared/search";
import {
  createBuilderRow,
  type FilterBuilderField,
  type FilterBuilderJoin,
  type FilterBuilderRow,
  queryToBuilderRows,
} from "@/renderer/lib/search/searchUi";

export type EditorMode = "builder" | "query";
export type OpenNewMode = "auto" | "query";

/** Note shown when a saved/typed query can't be represented by flat builder rows. */
export const BUILDER_FALLBACK_NOTE =
  "This query uses nested AND/OR, parentheses around mixed logic, or in: scopes. Edit it as a query, or start a simpler one in the builder.";

export const DEFAULT_FILTER_ACTIONS: FilterActions = {
  highlight: true,
  alert: "off",
  capture: "keep",
};

export interface FilterDraftPrefill {
  name?: string;
  description?: string;
  query?: string;
  color?: FilterColor;
}

export interface EditorDraftState {
  open: boolean;
  editingId: string | null;
  draft: FilterRuleInput;
  mode: EditorMode;
  rows: FilterBuilderRow[];
  join: FilterBuilderJoin;
  builderNote: string | null;
}

export function blankFilterDraft(): FilterRuleInput {
  return {
    name: "",
    description: "",
    query: "",
    color: "cheese",
    enabled: true,
    actions: { ...DEFAULT_FILTER_ACTIONS },
  };
}

export function filterRuleToDraft(rule: FilterRule): FilterRuleInput {
  return {
    name: rule.name,
    description: rule.description,
    query: rule.query,
    color: rule.color,
    enabled: rule.enabled,
    actions: { ...rule.actions },
  };
}

export function normalizeDraftForSave(draft: FilterRuleInput): FilterRuleInput {
  return {
    name: normalizeFilterName(draft.name),
    description: draft.description.trim(),
    query: draft.query.trim(),
    color: draft.color,
    enabled: draft.enabled,
    actions: {
      highlight: draft.actions.highlight,
      alert: draft.actions.alert,
      capture: draft.actions.capture,
    },
  };
}

/** Default value for a builder row after picking a new field. */
export function defaultBuilderValue(field: FilterBuilderField): string {
  if (field === "dir") return "in";
  if (field === "state") return "handshake";
  if (field === "origin") return "relayed";
  return "";
}

/** Map query aliases (`incoming`, `handshaking`, …) onto the builder's option values. */
function normalizeBuilderRow(row: FilterBuilderRow): FilterBuilderRow {
  if (row.field === "dir") {
    if (row.value === "incoming") return { ...row, value: "in" };
    if (row.value === "outgoing") return { ...row, value: "out" };
  }
  if (row.field === "state") {
    if (row.value === "handshaking") return { ...row, value: "handshake" };
    if (row.value === "config") return { ...row, value: "configuration" };
  }
  if (row.field === "origin") {
    if (row.value === "direct") return { ...row, value: "relayed" };
    if (row.value === "proxy_generated") return { ...row, value: "generated" };
    if (row.value === "proxy_rewritten") return { ...row, value: "rewritten" };
  }
  return row;
}

export function convertQueryForBuilder(
  query: string,
): { rows: FilterBuilderRow[]; join: FilterBuilderJoin } | null {
  const converted = queryToBuilderRows(query);
  if (!converted) return null;
  return { rows: converted.rows.map(normalizeBuilderRow), join: converted.join };
}

/** Explain why a query needs the raw Query tab; null when it converts or is invalid/empty. */
export function builderFallbackNote(query: string): string | null {
  const trimmed = query.trim();
  if (!trimmed) return null;
  const parsed = parseSearchQuery(trimmed);
  const blocked = parsed.diagnostics.some(
    (diagnostic) => diagnostic.kind === "error" || diagnostic.kind === "incomplete",
  );
  if (blocked || !parsed.ast) return null;
  if (queryToBuilderRows(trimmed)) return null;
  return BUILDER_FALLBACK_NOTE;
}

export function buildNewDraftState(
  prefill: FilterDraftPrefill = {},
  requestedMode: OpenNewMode = "auto",
): EditorDraftState {
  const draft: FilterRuleInput = {
    ...blankFilterDraft(),
    name: prefill.name ?? "",
    description: prefill.description ?? "",
    query: prefill.query ?? "",
    color: prefill.color ?? "cheese",
  };

  if (requestedMode === "query") {
    return {
      open: true,
      editingId: null,
      draft,
      mode: "query",
      rows: [createBuilderRow("text")],
      join: "all",
      builderNote: null,
    };
  }

  if (draft.query.trim()) {
    const converted = convertQueryForBuilder(draft.query);
    if (converted) {
      return {
        open: true,
        editingId: null,
        draft,
        mode: "builder",
        rows: converted.rows,
        join: converted.join,
        builderNote: null,
      };
    }
    return {
      open: true,
      editingId: null,
      draft,
      mode: "query",
      rows: [createBuilderRow("text")],
      join: "all",
      builderNote: builderFallbackNote(draft.query),
    };
  }

  return {
    open: true,
    editingId: null,
    draft,
    mode: "builder",
    rows: [createBuilderRow("text")],
    join: "all",
    builderNote: null,
  };
}

export function buildRuleDraftState(rule: FilterRule): EditorDraftState {
  const draft = filterRuleToDraft(rule);
  const converted = convertQueryForBuilder(rule.query);
  if (converted) {
    return {
      open: true,
      editingId: rule.id,
      draft,
      mode: "builder",
      rows: converted.rows,
      join: converted.join,
      builderNote: null,
    };
  }
  return {
    open: true,
    editingId: rule.id,
    draft,
    mode: "query",
    rows: [createBuilderRow("text")],
    join: "all",
    builderNote: builderFallbackNote(rule.query),
  };
}

/** `Chat & commands` → `Chat & commands copy`, `… copy 2`, … within the name limit. */
export function uniqueCopyName(name: string, existing: readonly FilterRule[]): string {
  return uniqueNameWithCopySuffix(
    name,
    existing.map((rule) => normalizeFilterName(rule.name)),
    "Filter",
    MAX_FILTER_NAME,
  );
}
