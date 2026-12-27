import {
  FILTER_COLORS,
  type FilterActions,
  type FilterColor,
  type FilterRule,
  type FilterRuleInput,
} from "@shared/contracts/models";
import { MAX_QUERY_LENGTH, parseSearchQuery, walkQueryLeaves } from "@shared/search";
import { isRecord } from "@shared/validation/guards";

export const MAX_FILTER_NAME = 48;
export const MAX_FILTER_DESCRIPTION = 160;
export const MAX_FILTERS = 50;
export const MAX_RECENT_SEARCHES = 8;
export const FILTERS_EXPORT_FORMAT = "cheese-filters@1";

export interface FilterRuleFieldErrors {
  name?: string;
  description?: string;
  query?: string;
  color?: string;
  actions?: string;
}

export function normalizeFilterName(name: string): string {
  return name.trim().replace(/\s+/g, " ");
}

/** `Name` → `Name copy`, `Name copy 2`, … within `maxLength`, avoiding existing names. */
export function uniqueNameWithCopySuffix(
  base: string,
  existingNames: readonly string[],
  fallback: string,
  maxLength: number,
): string {
  const taken = new Set(existingNames.map((name) => name.toLowerCase()));
  const normalized = normalizeFilterName(base) || fallback;
  const withSuffix = (suffix: string): string => {
    const room = Math.max(1, maxLength - suffix.length);
    return `${normalized.slice(0, room).trimEnd()}${suffix}`;
  };
  const first = withSuffix(" copy");
  if (!taken.has(first.toLowerCase())) return first;
  for (let index = 2; index <= 999; index += 1) {
    const candidate = withSuffix(` copy ${index}`);
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  return first;
}

export function isFilterColor(value: unknown): value is FilterColor {
  return typeof value === "string" && (FILTER_COLORS as readonly string[]).includes(value);
}

export function isFilterAlertMode(value: unknown): value is FilterActions["alert"] {
  return value === "off" || value === "toast" || value === "desktop";
}

export function isFilterCaptureMode(value: unknown): value is FilterActions["capture"] {
  return value === "keep" || value === "ignore";
}

/**
 * Validate and normalize an untrusted filter rule payload. Returns null when the
 * shape is wrong; length/value rules are checked by {@link validateFilterRule}.
 */
export function readFilterRuleInput(value: unknown): FilterRuleInput | null {
  if (!isRecord(value)) return null;
  const { name, description, query, color, enabled, actions } = value;
  if (
    typeof name !== "string" ||
    typeof description !== "string" ||
    typeof query !== "string" ||
    typeof enabled !== "boolean" ||
    !isFilterColor(color) ||
    !isRecord(actions)
  ) {
    return null;
  }
  if (
    typeof actions.highlight !== "boolean" ||
    !isFilterAlertMode(actions.alert) ||
    !isFilterCaptureMode(actions.capture)
  ) {
    return null;
  }
  return {
    name: normalizeFilterName(name),
    description: description.trim(),
    query: query.trim(),
    color,
    enabled,
    actions: {
      highlight: actions.highlight,
      alert: actions.alert,
      capture: actions.capture,
    },
  };
}

export function validateFilterQuery(query: string): string | undefined {
  const trimmed = query.trim();
  if (!trimmed) return "Enter a query for this filter.";
  if (trimmed.length > MAX_QUERY_LENGTH) {
    return `Keep the query under ${MAX_QUERY_LENGTH.toLocaleString("en-US")} characters.`;
  }
  const parsed = parseSearchQuery(trimmed);
  const blocking = parsed.diagnostics.find((diagnostic) => diagnostic.kind === "error");
  if (blocking) return blocking.message;
  const incomplete = parsed.diagnostics.find((diagnostic) => diagnostic.kind === "incomplete");
  if (incomplete) return incomplete.message;
  if (!parsed.ast || !parsed.active) return "Enter a query for this filter.";
  return undefined;
}

/**
 * Capture exclusions run synchronously before each packet is stored, so they
 * are restricted to metadata-only queries (no payload scanning on receive).
 */
export function validateFilterActions(actions: FilterActions, query: string): string | undefined {
  if (actions.capture !== "ignore") return undefined;
  const parsed = parseSearchQuery(query.trim());
  if (parsed.requiresContent || parsed.textScopes.some((scope) => scope !== "meta")) {
    return "Capture exclusions must use metadata-only queries (no strings:, json:, hex:, or content in: scopes).";
  }
  let hasInQualifier = false;
  let hasOtherLeaf = false;
  walkQueryLeaves(parsed.ast, (leaf) => {
    if (leaf.kind === "in") hasInQualifier = true;
    else hasOtherLeaf = true;
  });
  if (!hasOtherLeaf && (hasInQualifier || !parsed.ast)) {
    return "Capture exclusions must include a packet condition beyond an in: scope.";
  }
  return undefined;
}

export function validateFilterRule(
  input: FilterRuleInput,
  existing: readonly FilterRule[],
  currentId?: string,
): FilterRuleFieldErrors {
  const errors: FilterRuleFieldErrors = {};
  const name = normalizeFilterName(input.name);
  if (!name) {
    errors.name = "Give this filter a name.";
  } else if (name.length > MAX_FILTER_NAME) {
    errors.name = `Keep the name under ${MAX_FILTER_NAME} characters.`;
  } else if (
    existing.some((rule) => rule.id !== currentId && rule.name.toLowerCase() === name.toLowerCase())
  ) {
    errors.name = "A filter with this name already exists.";
  }

  if (input.description.trim().length > MAX_FILTER_DESCRIPTION) {
    errors.description = `Keep the description under ${MAX_FILTER_DESCRIPTION} characters.`;
  }

  const queryError = validateFilterQuery(input.query);
  if (queryError) errors.query = queryError;

  if (!isFilterColor(input.color)) errors.color = "Choose a filter color.";
  if (!isFilterAlertMode(input.actions.alert) || !isFilterCaptureMode(input.actions.capture)) {
    errors.actions = "Choose valid filter actions.";
  } else {
    const actionsError = validateFilterActions(input.actions, input.query);
    if (actionsError) errors.actions = actionsError;
  }

  return errors;
}

export const MAX_FILTER_ID_LENGTH = 200;

/**
 * Sanitize persisted or externally edited saved rules. Invalid entries,
 * duplicate ids, invalid queries/actions, and duplicate names are dropped so a
 * hand-edited or corrupt `filters.json` degrades instead of failing bootstrap.
 */
export function sanitizeFilterRules(value: unknown): FilterRule[] {
  if (!Array.isArray(value)) return [];
  const rules: FilterRule[] = [];
  const seenIds = new Set<string>();
  for (const raw of value) {
    if (rules.length >= MAX_FILTERS) break;
    if (!isRecord(raw)) continue;
    const input = readFilterRuleInput(raw);
    if (!input) continue;
    const { id, createdAt, updatedAt } = raw;
    if (typeof id !== "string" || !id || id.length > MAX_FILTER_ID_LENGTH) continue;
    if (seenIds.has(id)) continue;
    if (
      typeof createdAt !== "number" ||
      !Number.isFinite(createdAt) ||
      typeof updatedAt !== "number" ||
      !Number.isFinite(updatedAt)
    ) {
      continue;
    }
    const errors = validateFilterRule(input, rules);
    if (Object.values(errors).some(Boolean)) continue;
    seenIds.add(id);
    rules.push({ ...input, id, createdAt, updatedAt });
  }
  return rules;
}

/** Normalize a list of recent search strings (max 8, trimmed, unique, non-empty). */
export function normalizeRecentSearches(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  if (value.some((entry) => typeof entry !== "string")) return null;
  const result: string[] = [];
  for (const entry of value as string[]) {
    const trimmed = entry.trim();
    if (!trimmed || trimmed.length > MAX_QUERY_LENGTH) continue;
    if (result.some((existing) => existing === trimmed)) continue;
    result.push(trimmed);
    if (result.length >= MAX_RECENT_SEARCHES) break;
  }
  return result;
}

export function stripRuleForExport(rule: FilterRule): FilterRuleInput {
  return {
    name: rule.name,
    description: rule.description,
    query: rule.query,
    color: rule.color,
    enabled: rule.enabled,
    actions: { ...rule.actions },
  };
}
