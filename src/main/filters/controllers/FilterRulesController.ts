import { randomUUID } from "node:crypto";
import type {
  ActionResult,
  FilterConfigSnapshot,
  FilterProfile,
  FilterRule,
} from "@shared/contracts/models";
import {
  type FilterRuleFieldErrors,
  MAX_FILTERS,
  normalizeRecentSearches,
  readFilterRuleInput,
  validateFilterRule,
} from "@shared/filters/filters";
import { fail, ok } from "@/main/actionResult";
import {
  type ConfigWriteFailure,
  FILTER_SAVE_FAILURE,
  type FilterConfigPatch,
} from "@/main/filters/filterServiceTypes";

export interface FilterRulesControllerOptions {
  getFilters: () => FilterRule[];
  now: () => number;
  commit: (
    patch: FilterConfigPatch,
    failure: ConfigWriteFailure,
  ) => ActionResult<FilterConfigSnapshot>;
  writeRecentSearches: (recents: string[]) => string[];
  getRecentSearches: () => string[];
}

/** Saved-filter CRUD, import merge/replace, and recent-search persistence. */
export class FilterRulesController {
  constructor(private readonly options: FilterRulesControllerOptions) {}

  private commitFilters(next: FilterRule[]): ActionResult<FilterConfigSnapshot> {
    return this.options.commit({ filters: next }, FILTER_SAVE_FAILURE);
  }

  private firstFilterError(errors: FilterRuleFieldErrors): string | undefined {
    return Object.values(errors).find(Boolean);
  }

  createFilter(input: unknown): ActionResult<{
    filter: FilterRule;
    filters: FilterRule[];
    profiles: FilterProfile[];
    activeProfileId: string | null;
  }> {
    const parsed = readFilterRuleInput(input);
    if (!parsed) {
      return fail("invalid_filter", "Invalid filter", "The filter payload is malformed.");
    }
    const errors = validateFilterRule(parsed, this.options.getFilters());
    const message = this.firstFilterError(errors);
    if (message) return fail("invalid_filter", "Check the filter", message);
    if (this.options.getFilters().length >= MAX_FILTERS) {
      return fail(
        "filter_limit",
        "Filter limit reached",
        `Cheese supports up to ${MAX_FILTERS} saved filters. Delete one before adding another.`,
      );
    }
    const now = this.options.now();
    const rule: FilterRule = { ...parsed, id: randomUUID(), createdAt: now, updatedAt: now };
    const committed = this.commitFilters([...this.options.getFilters(), rule]);
    if (!committed.ok) return committed;
    const saved = committed.data.filters.find((entry) => entry.id === rule.id) ?? rule;
    return ok({
      filter: saved,
      filters: committed.data.filters,
      profiles: committed.data.profiles,
      activeProfileId: committed.data.activeProfileId,
    });
  }

  updateFilter(
    id: unknown,
    input: unknown,
  ): ActionResult<{
    filter: FilterRule;
    filters: FilterRule[];
    profiles: FilterProfile[];
    activeProfileId: string | null;
  }> {
    if (typeof id !== "string" || !id) {
      return fail("invalid_filter", "Invalid filter", "The filter identifier is invalid.");
    }
    const existing = this.options.getFilters().find((rule) => rule.id === id);
    if (!existing) {
      return fail("filter_not_found", "Filter not found", "That filter no longer exists.");
    }
    const parsed = readFilterRuleInput(input);
    if (!parsed) {
      return fail("invalid_filter", "Invalid filter", "The filter payload is malformed.");
    }
    const errors = validateFilterRule(parsed, this.options.getFilters(), id);
    const message = this.firstFilterError(errors);
    if (message) return fail("invalid_filter", "Check the filter", message);
    const updated: FilterRule = {
      ...parsed,
      id,
      createdAt: existing.createdAt,
      updatedAt: this.options.now(),
    };
    const committed = this.commitFilters(
      this.options.getFilters().map((rule) => (rule.id === id ? updated : rule)),
    );
    if (!committed.ok) return committed;
    const saved = committed.data.filters.find((entry) => entry.id === id) ?? updated;
    return ok({
      filter: saved,
      filters: committed.data.filters,
      profiles: committed.data.profiles,
      activeProfileId: committed.data.activeProfileId,
    });
  }

  deleteFilter(id: unknown): ActionResult<{
    filters: FilterRule[];
    profiles: FilterProfile[];
    activeProfileId: string | null;
  }> {
    if (typeof id !== "string" || !id) {
      return fail("invalid_filter", "Invalid filter", "The filter identifier is invalid.");
    }
    if (!this.options.getFilters().some((rule) => rule.id === id)) {
      return fail("filter_not_found", "Filter not found", "That filter no longer exists.");
    }
    const committed = this.commitFilters(
      this.options.getFilters().filter((rule) => rule.id !== id),
    );
    if (!committed.ok) return committed;
    return ok({
      filters: committed.data.filters,
      profiles: committed.data.profiles,
      activeProfileId: committed.data.activeProfileId,
    });
  }

  setFilterEnabled(
    id: unknown,
    enabled: unknown,
  ): ActionResult<{
    filters: FilterRule[];
    profiles: FilterProfile[];
    activeProfileId: string | null;
  }> {
    if (typeof id !== "string" || !id) {
      return fail("invalid_filter", "Invalid filter", "The filter identifier is invalid.");
    }
    if (typeof enabled !== "boolean") {
      return fail("invalid_filter", "Invalid filter", "The enabled state must be true or false.");
    }
    const existing = this.options.getFilters().find((rule) => rule.id === id);
    if (!existing) {
      return fail("filter_not_found", "Filter not found", "That filter no longer exists.");
    }
    const updated: FilterRule = { ...existing, enabled, updatedAt: this.options.now() };
    const committed = this.commitFilters(
      this.options.getFilters().map((rule) => (rule.id === id ? updated : rule)),
    );
    if (!committed.ok) return committed;
    return ok({
      filters: committed.data.filters,
      profiles: committed.data.profiles,
      activeProfileId: committed.data.activeProfileId,
    });
  }

  importFilters(
    rules: unknown,
    mode: unknown,
  ): ActionResult<{
    filters: FilterRule[];
    imported: number;
    skipped: string[];
    profiles: FilterProfile[];
    activeProfileId: string | null;
  }> {
    if (mode !== "merge" && mode !== "replace") {
      return fail(
        "invalid_filter",
        "Invalid import",
        "Choose whether to merge or replace your filters.",
      );
    }
    if (!Array.isArray(rules)) {
      return fail("invalid_filter", "Invalid import", "The import must contain a list of filters.");
    }
    if (rules.length === 0) {
      return fail("invalid_filter", "Nothing to import", "The import did not contain any filters.");
    }
    if (rules.length > MAX_FILTERS * 4) {
      return fail("invalid_filter", "Invalid import", "The import contains too many entries.");
    }
    const working: FilterRule[] = mode === "replace" ? [] : [...this.options.getFilters()];
    const skipped: string[] = [];
    let imported = 0;
    const now = this.options.now();
    rules.forEach((raw, index) => {
      const label = `Item ${index + 1}`;
      const parsed = readFilterRuleInput(raw);
      if (!parsed) {
        skipped.push(`${label}: invalid filter data.`);
        return;
      }
      if (working.length >= MAX_FILTERS) {
        skipped.push(
          `${label} (“${parsed.name || "unnamed"}”): filter limit of ${MAX_FILTERS} reached.`,
        );
        return;
      }
      const errors = validateFilterRule(parsed, working);
      const message = this.firstFilterError(errors);
      if (message) {
        skipped.push(`${label} (“${parsed.name || "unnamed"}”): ${message}`);
        return;
      }
      working.push({ ...parsed, id: randomUUID(), createdAt: now, updatedAt: now });
      imported += 1;
    });
    if (imported === 0) {
      return fail(
        "no_valid_filters",
        "No valid filters to import",
        skipped[0] ?? "The import did not contain any valid filters.",
        skipped.length > 1 ? `${skipped.length - 1} more item(s) were skipped.` : undefined,
      );
    }
    const committed = this.commitFilters(working);
    if (!committed.ok) return committed;
    return ok({
      filters: committed.data.filters,
      imported,
      skipped,
      profiles: committed.data.profiles,
      activeProfileId: committed.data.activeProfileId,
    });
  }

  saveRecentSearches(recents: unknown): ActionResult<{ recentSearches: string[] }> {
    const normalized = normalizeRecentSearches(recents);
    if (!normalized) {
      return fail(
        "invalid_filter",
        "Invalid searches",
        "Recent searches must be a list of query strings.",
      );
    }
    try {
      this.options.writeRecentSearches(normalized);
    } catch (error) {
      return fail(
        "filter_save_failed",
        "Could not save recent searches",
        "Cheese could not write your recent searches to app data.",
        undefined,
        error instanceof Error ? error.message : String(error),
      );
    }
    return ok({ recentSearches: [...this.options.getRecentSearches()] });
  }
}
