import type { FilterColor, FilterMatchResult, FilterRule } from "@shared/contracts/models";

export const ROW_HEIGHT = 44;
export const FRESH_WINDOW_MS = 700;
export const ROW_ID_PREFIX = "packet-row-";
export const LIST_GRID = "grid grid-cols-[46px_minmax(0,1fr)_68px_98px_28px] items-center";

export interface RowHighlight {
  color: FilterColor;
  names: string[];
}

export function buildHighlightMap(
  rules: readonly FilterRule[],
  results: readonly FilterMatchResult[],
): Map<number, RowHighlight> {
  const map = new Map<number, RowHighlight>();
  if (rules.length === 0 || results.length === 0) return map;
  const byRule = new Map(results.map((entry) => [entry.id, entry]));
  for (const rule of rules) {
    if (!rule.enabled || !rule.actions.highlight) continue;
    const result = byRule.get(rule.id);
    if (!result) continue;
    for (const id of result.packetIds) {
      const existing = map.get(id);
      if (existing) {
        if (!existing.names.includes(rule.name)) existing.names.push(rule.name);
      } else {
        map.set(id, { color: rule.color, names: [rule.name] });
      }
    }
  }
  return map;
}
