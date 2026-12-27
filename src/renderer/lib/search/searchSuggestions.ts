import { QUALIFIER_HELP, type QualifierKey, resolveQualifierKey } from "@shared/search";

export interface SearchSuggestion {
  id: string;
  section: "recents" | "filters" | "values";
  /** Text shown as the primary label. */
  label: string;
  description: string;
  replaceStart: number;
  replaceEnd: number;
  insertText: string;
}

export interface SuggestionInput {
  raw: string;
  caret?: number;
  packetNames: readonly string[];
  packetIds: readonly string[];
  states: readonly string[];
  sessions: readonly number[];
  versions: readonly string[];
  recents: readonly string[];
  /** Payload channel identifiers observed in the current capture. */
  channels?: readonly string[];
  limit?: number;
}

const QUALIFIER_ORDER: QualifierKey[] = [
  "packet",
  "channel",
  "dir",
  "state",
  "origin",
  "size",
  "id",
  "session",
  "version",
  "in",
  "strings",
  "json",
  "hex",
];

const DIR_VALUES = [
  { value: "in", description: "incoming — server → client" },
  { value: "out", description: "outgoing — client → server" },
];

const STATE_VALUES = [
  { value: "handshake", description: "Handshake" },
  { value: "status", description: "Status" },
  { value: "login", description: "Login" },
  { value: "configuration", description: "Configuration" },
  { value: "play", description: "Play" },
];

const ORIGIN_VALUES = [
  { value: "relayed", description: "Relayed unchanged from a peer" },
  { value: "generated", description: "Proxy generated" },
  { value: "rewritten", description: "Proxy rewritten" },
  { value: "proxy", description: "Generated or rewritten by the proxy" },
];

const SCOPE_VALUES = [
  { value: "strings", description: "Strings view text" },
  { value: "json", description: "JSON keys and values" },
  { value: "hex", description: "Raw payload bytes" },
  { value: "meta", description: "Packet metadata only" },
  { value: "all", description: "Metadata and every content view" },
];

const SIZE_EXAMPLES = [
  { value: ">1kb", description: "larger than 1 KB" },
  { value: "<64b", description: "smaller than 64 bytes" },
  { value: "1kb..4kb", description: "between 1 KB and 4 KB" },
  { value: ">16kb", description: "large payloads" },
];

const MAX_SUGGESTIONS = 9;

function tokenBounds(raw: string, caret: number): { start: number; end: number } {
  let start = caret;
  while (start > 0) {
    const char = raw[start - 1] ?? "";
    if (/\s/.test(char) || char === "(" || char === ")") break;
    start -= 1;
  }
  let end = caret;
  while (end < raw.length) {
    const char = raw[end] ?? "";
    if (/\s/.test(char) || char === "(" || char === ")") break;
    end += 1;
  }
  return { start, end };
}

function valueSuggestions(
  key: QualifierKey,
  partial: string,
  replaceStart: number,
  context: SuggestionInput,
): Array<{ value: string; description: string }> {
  const needle = partial.toLowerCase();
  switch (key) {
    case "packet":
      return context.packetNames
        .filter((name) => name.toLowerCase().includes(needle))
        .sort((left, right) => {
          const leftStarts = left.toLowerCase().startsWith(needle) ? 0 : 1;
          const rightStarts = right.toLowerCase().startsWith(needle) ? 0 : 1;
          return leftStarts - rightStarts;
        })
        .slice(0, 8)
        .map((name) => ({ value: name, description: "packet name" }));
    case "channel":
      return (context.channels ?? [])
        .filter((channel) => channel.toLowerCase().includes(needle))
        .sort((left, right) => {
          const leftStarts = left.toLowerCase().startsWith(needle) ? 0 : 1;
          const rightStarts = right.toLowerCase().startsWith(needle) ? 0 : 1;
          return leftStarts - rightStarts;
        })
        .slice(0, 8)
        .map((channel) => ({ value: channel, description: "payload channel" }));
    case "id":
      return context.packetIds
        .filter((id) => id.toLowerCase().startsWith(needle))
        .slice(0, 8)
        .map((id) => ({ value: id, description: "packet id" }));
    case "session":
      return context.sessions
        .map(String)
        .filter((id) => id.startsWith(needle))
        .slice(0, 8)
        .map((id) => ({ value: id, description: "session id" }));
    case "version":
      return context.versions
        .filter((version) => version.toLowerCase().startsWith(needle))
        .slice(0, 8)
        .map((version) => ({ value: version, description: "Minecraft version" }));
    case "dir":
      return DIR_VALUES.filter((entry) => entry.value.startsWith(needle));
    case "state":
      return STATE_VALUES.filter((entry) => entry.value.startsWith(needle));
    case "origin":
      return ORIGIN_VALUES.filter((entry) => entry.value.startsWith(needle));
    case "in":
      return SCOPE_VALUES.filter((entry) => entry.value.startsWith(needle));
    case "size":
      return SIZE_EXAMPLES.filter(
        (entry) => needle.length === 0 || entry.value.toLowerCase().startsWith(needle),
      );
    case "strings":
    case "json":
    case "hex":
      return [];
  }
  void replaceStart;
  return [];
}

/**
 * Context-aware suggestions for the search box: qualifier names while typing
 * a word, capture-derived values after `qualifier:`, and recent searches when
 * the box is empty.
 */
export function buildSearchSuggestions(context: SuggestionInput): SearchSuggestion[] {
  const raw = context.raw;
  const caret = Math.max(0, Math.min(raw.length, context.caret ?? raw.length));
  const limit = context.limit ?? MAX_SUGGESTIONS;

  // Empty query: recent searches + all qualifiers.
  if (raw.trim().length === 0) {
    const suggestions: SearchSuggestion[] = [];
    for (const [index, recent] of context.recents.slice(0, 4).entries()) {
      suggestions.push({
        id: `recent-${index}`,
        section: "recents",
        label: recent,
        description: "Recent search",
        replaceStart: 0,
        replaceEnd: raw.length,
        insertText: `${recent} `,
      });
    }
    for (const key of QUALIFIER_ORDER) {
      suggestions.push({
        id: `filter-${key}`,
        section: "filters",
        label: `${key}:`,
        description: QUALIFIER_HELP[key],
        replaceStart: 0,
        replaceEnd: raw.length,
        insertText: `${key}:`,
      });
    }
    return suggestions.slice(0, limit);
  }

  const bounds = tokenBounds(raw, caret);
  const tokenStart = bounds.start;
  let token = raw.slice(tokenStart, caret);
  let negatedPrefix = "";
  if (token.startsWith("-")) {
    negatedPrefix = "-";
    token = token.slice(1);
  }
  if (!token) return [];

  const colonIndex = token.indexOf(":");
  if (colonIndex === -1) {
    const needle = token.toLowerCase();
    const keys = QUALIFIER_ORDER.filter((key) => key.startsWith(needle));
    return keys.slice(0, limit).map((key) => ({
      id: `filter-${key}`,
      section: "filters" as const,
      label: `${negatedPrefix}${key}:`,
      description: QUALIFIER_HELP[key],
      replaceStart: tokenStart,
      replaceEnd: caret,
      insertText: `${negatedPrefix}${key}:`,
    }));
  }

  const keyRaw = token.slice(0, colonIndex);
  const canonical = resolveQualifierKey(keyRaw);
  if (!canonical) return [];
  const afterColon = token.slice(colonIndex + 1);
  let valuePartial = afterColon;
  let valueStart = tokenStart + colonIndex + 1;
  if (canonical === "in") {
    const lastComma = afterColon.lastIndexOf(",");
    if (lastComma >= 0) {
      const prefix = afterColon.slice(0, lastComma + 1);
      valuePartial = afterColon.slice(lastComma + 1);
      valueStart += prefix.length;
    }
  }
  // Quoted or regex values are free-form.
  if (valuePartial.startsWith('"') || valuePartial.startsWith("/")) return [];

  const items = valueSuggestions(canonical, valuePartial, valueStart, context);
  return items.slice(0, limit).map((item, index) => ({
    id: `value-${canonical}-${index}`,
    section: "values" as const,
    label: item.value,
    description: item.description,
    replaceStart: valueStart,
    replaceEnd: caret,
    insertText: `${item.value} `,
  }));
}

/** Apply a suggestion to the query string, placing the caret after the insertion. */
export function applySuggestion(
  raw: string,
  suggestion: Pick<SearchSuggestion, "replaceStart" | "replaceEnd" | "insertText">,
): { value: string; caret: number } {
  const start = Math.max(0, Math.min(raw.length, suggestion.replaceStart));
  const end = Math.max(start, Math.min(raw.length, suggestion.replaceEnd));
  const value = `${raw.slice(0, start)}${suggestion.insertText}${raw.slice(end)}`;
  return { value, caret: start + suggestion.insertText.length };
}
