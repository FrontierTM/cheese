import {
  type InterceptDirectionFilter,
  type InterceptRule,
  type InterceptRuleInput,
  type InterceptSnapshot,
  type InterceptStateFilter,
  readInterceptJson,
  splitInterceptPatterns,
} from "@shared/intercept";
import { isRecord } from "@shared/validation/guards";
import { stateLabel } from "@/renderer/lib/packets/protocol";
import { suggestNumberedName } from "@/renderer/lib/text/names";

export interface InterceptRuleDraft {
  /** null while composing a brand-new rule. */
  id: string | null;
  name: string;
  description: string;
  enabled: boolean;
  direction: InterceptDirectionFilter;
  state: InterceptStateFilter;
  /** Comma- or newline-separated packet globs, as typed in the form. */
  patternsText: string;
}

export const DIRECTION_FILTER_LABELS: Record<InterceptDirectionFilter, string> = {
  both: "Both directions",
  incoming: "Incoming (server → client)",
  outgoing: "Outgoing (client → server)",
};

export const STATE_FILTER_LABELS: Record<InterceptStateFilter, string> = {
  any: "Any state",
  handshaking: stateLabel("handshaking"),
  status: stateLabel("status"),
  login: stateLabel("login"),
  configuration: stateLabel("configuration"),
  play: stateLabel("play"),
};

export function patternsToText(patterns: readonly string[]): string {
  return patterns.join(", ");
}

export function textToPatterns(text: string): string[] {
  return splitInterceptPatterns([text]);
}

export function ruleDraftFromRecord(rule: InterceptRule): InterceptRuleDraft {
  return {
    id: rule.id,
    name: rule.name,
    description: rule.description,
    enabled: rule.enabled,
    direction: rule.direction,
    state: rule.state,
    patternsText: patternsToText(rule.patterns),
  };
}

export function suggestInterceptRuleName(existing: readonly Pick<InterceptRule, "name">[]): string {
  return suggestNumberedName(
    "Untitled rule",
    existing.map((rule) => rule.name),
  );
}

export function newInterceptRuleDraft(
  existing: readonly Pick<InterceptRule, "name">[],
): InterceptRuleDraft {
  return {
    id: null,
    name: suggestInterceptRuleName(existing),
    description: "",
    enabled: true,
    direction: "both",
    state: "any",
    patternsText: "*",
  };
}

export function ruleDraftToInput(draft: InterceptRuleDraft): InterceptRuleInput {
  return {
    name: draft.name,
    description: draft.description,
    enabled: draft.enabled,
    direction: draft.direction,
    state: draft.state,
    patterns: textToPatterns(draft.patternsText),
  };
}

export function isRuleDraftDirty(draft: InterceptRuleDraft, record: InterceptRule | null): boolean {
  if (!record) return true;
  return (
    draft.name !== record.name ||
    draft.description !== record.description ||
    draft.enabled !== record.enabled ||
    draft.direction !== record.direction ||
    draft.state !== record.state ||
    draft.patternsText !== patternsToText(record.patterns)
  );
}

export function formatRuleScope(rule: Pick<InterceptRule, "direction" | "state">): string {
  const direction =
    rule.direction === "both"
      ? "Both directions"
      : rule.direction === "incoming"
        ? "Incoming"
        : "Outgoing";
  const state = rule.state === "any" ? "Any state" : stateLabel(rule.state);
  return `${direction} · ${state}`;
}

export function interceptSummaryLine(snapshot: InterceptSnapshot): string {
  const rules = snapshot.config.rules;
  const enabledRules = rules.filter((rule) => rule.enabled).length;
  const parts = [
    snapshot.config.enabled ? "Intercept on" : "Intercept off",
    `${rules.length} ${rules.length === 1 ? "rule" : "rules"} (${enabledRules} enabled)`,
  ];
  const queued = Math.max(0, snapshot.queue.length - 1);
  if (snapshot.pausedId) {
    parts.push(queued === 0 ? "1 paused" : `1 paused · ${queued} queued`);
  }
  return parts.join(" · ");
}

/** Client-side JSON check for enabling Resume; mirrors the main-process gate. */
export function interceptJsonError(text: string): string | null {
  const read = readInterceptJson(text);
  if (!read.ok) return read.error;
  if (!isRecord(read.value)) return "Packet data must be a JSON object.";
  return null;
}
