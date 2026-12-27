import type { FilterColor, FilterRule, FilterRuleInput } from "@shared/contracts/models";
import {
  FILTERS_EXPORT_FORMAT,
  MAX_FILTERS,
  readFilterRuleInput,
  stripRuleForExport,
} from "@shared/filters/filters";

export interface FilterColorMeta {
  value: FilterColor;
  label: string;
  /** Solid dot / small marker. */
  dot: string;
  /** Text accent. */
  text: string;
  /** Pill / chip style. */
  chip: string;
  /** Selected swatch button. */
  swatchActive: string;
  /** Row wash when a highlight rule matches. */
  wash: string;
  /** Thin right-edge highlight bar in the packet list. */
  rail: string;
}

export const FILTER_COLOR_META: Record<FilterColor, FilterColorMeta> = {
  cheese: {
    value: "cheese",
    label: "Orange",
    dot: "bg-cheese",
    text: "text-cheese-soft",
    chip: "border-cheese/30 bg-cheese/10 text-cheese-soft",
    swatchActive: "border-cheese ring-2 ring-cheese/40",
    wash: "bg-cheese/[0.08]",
    rail: "bg-cheese",
  },
  mint: {
    value: "mint",
    label: "Mint",
    dot: "bg-mint",
    text: "text-mint",
    chip: "border-mint/30 bg-mint/10 text-mint",
    swatchActive: "border-mint ring-2 ring-mint/40",
    wash: "bg-mint/[0.07]",
    rail: "bg-mint",
  },
  coral: {
    value: "coral",
    label: "Coral",
    dot: "bg-coral",
    text: "text-coral",
    chip: "border-coral/30 bg-coral/10 text-coral",
    swatchActive: "border-coral ring-2 ring-coral/40",
    wash: "bg-coral/[0.07]",
    rail: "bg-coral",
  },
  sky: {
    value: "sky",
    label: "Sky",
    dot: "bg-sky-400",
    text: "text-sky-300",
    chip: "border-sky-400/30 bg-sky-400/10 text-sky-300",
    swatchActive: "border-sky-400 ring-2 ring-sky-400/40",
    wash: "bg-sky-400/[0.08]",
    rail: "bg-sky-400",
  },
  amber: {
    value: "amber",
    label: "Amber",
    dot: "bg-amber-400",
    text: "text-amber-300",
    chip: "border-amber-400/30 bg-amber-400/10 text-amber-300",
    swatchActive: "border-amber-400 ring-2 ring-amber-400/40",
    wash: "bg-amber-400/[0.08]",
    rail: "bg-amber-400",
  },
  lime: {
    value: "lime",
    label: "Lime",
    dot: "bg-lime-400",
    text: "text-lime-300",
    chip: "border-lime-400/30 bg-lime-400/10 text-lime-300",
    swatchActive: "border-lime-400 ring-2 ring-lime-400/40",
    wash: "bg-lime-400/[0.07]",
    rail: "bg-lime-400",
  },
  teal: {
    value: "teal",
    label: "Teal",
    dot: "bg-teal-400",
    text: "text-teal-300",
    chip: "border-teal-400/30 bg-teal-400/10 text-teal-300",
    swatchActive: "border-teal-400 ring-2 ring-teal-400/40",
    wash: "bg-teal-400/[0.08]",
    rail: "bg-teal-400",
  },
  rose: {
    value: "rose",
    label: "Rose",
    dot: "bg-rose-400",
    text: "text-rose-300",
    chip: "border-rose-400/30 bg-rose-400/10 text-rose-300",
    swatchActive: "border-rose-400 ring-2 ring-rose-400/40",
    wash: "bg-rose-400/[0.08]",
    rail: "bg-rose-400",
  },
};

export const FILTER_COLOR_ORDER: readonly FilterColor[] = [
  "cheese",
  "mint",
  "coral",
  "sky",
  "amber",
  "lime",
  "teal",
  "rose",
];

export function filterColorMeta(color: FilterColor): FilterColorMeta {
  return FILTER_COLOR_META[color] ?? FILTER_COLOR_META.cheese;
}

export interface FilterTemplate {
  key: string;
  name: string;
  description: string;
  query: string;
  color: FilterColor;
}

export const FILTER_TEMPLATES: readonly FilterTemplate[] = [
  {
    key: "chat",
    name: "Chat & commands",
    description: "Player chat, system messages, and chat commands.",
    query: "packet:*chat*",
    color: "sky",
  },
  {
    key: "errors",
    name: "Disconnects & errors",
    description: "Disconnect reasons, kicks, and error-like packets.",
    query: "packet:disconnect OR packet:kick_disconnect OR packet:*error*",
    color: "rose",
  },
  {
    key: "big",
    name: "Big packets",
    description: "Single payloads larger than 16 KB.",
    query: "size:>16kb",
    color: "cheese",
  },
  {
    key: "chunks",
    name: "Chunk streaming",
    description: "Chunk data, lighting, and chunk batch bookkeeping.",
    query: "packet:map_chunk OR packet:update_light OR packet:chunk_batch_*",
    color: "lime",
  },
  {
    key: "keepalive",
    name: "Keep-alives & time sync",
    description: "Noise packets — enable Exclude from capture when noise gets in the way.",
    query: "packet:keep_alive OR packet:update_time",
    color: "teal",
  },
  {
    key: "movement",
    name: "Player movement",
    description: "Position, look, teleport, and entity movement traffic.",
    query:
      "packet:position OR packet:position_look OR packet:look OR packet:flying OR packet:player_position OR packet:rel_entity_move OR packet:entity_move_look OR packet:entity_teleport OR packet:entity_look OR packet:entity_head_rotation OR packet:teleport_confirm OR packet:entity_velocity",
    color: "amber",
  },
  {
    key: "inventory",
    name: "Inventory & containers",
    description: "Window contents, slot updates, clicks, and transactions.",
    query:
      "packet:*window* OR packet:set_slot OR packet:set_creative_slot OR packet:held_item_slot OR packet:transaction",
    color: "coral",
  },
  {
    key: "plugin",
    name: "Plugin channels",
    description: "Custom payload, login plugin-query, and channel-identified packets.",
    query: "channel:* OR packet:custom_payload OR packet:login_plugin_request*",
    color: "mint",
  },
];

export interface QuerySnippet {
  title: string;
  query: string;
  description: string;
}

export const QUERY_SNIPPETS: readonly QuerySnippet[] = [
  {
    title: "Exact packet",
    query: "packet:map_chunk",
    description: "Match one packet name exactly (case-insensitive).",
  },
  {
    title: "Wildcard names",
    query: "packet:chunk_batch_*",
    description: "* matches any run of characters, ? matches one character.",
  },
  {
    title: "Regex packet name",
    query: "packet:/^entity_/",
    description: "/regex/ is case-insensitive by default; add the c flag for case-sensitive.",
  },
  {
    title: "Several qualifiers",
    query: "dir:in state:play size:>16kb",
    description: "Space-separated terms are ANDed together.",
  },
  {
    title: "Payload channel",
    query: "channel:minecraft:brand",
    description: "Custom payload channel identifiers support wildcards, quotes, and /regex/.",
  },
  {
    title: "Hide noise",
    query: "-packet:keep_alive -packet:update_time",
    description: "A leading - (or NOT) excludes matching packets.",
  },
  {
    title: "One session",
    query: "session:3",
    description: "Exact session id; ranges like session:1..4 also work.",
  },
  {
    title: "Size range",
    query: "size:1kb..16kb",
    description: "Comparators >, >=, <, <= and ranges a..b with b/kb/mb units.",
  },
  {
    title: "Packet id list",
    query: "id:0x27,0x28",
    description: "Hex (0x..) or decimal ids, lists, and ranges like 0x00..0x10.",
  },
  {
    title: "Strings text",
    query: 'strings:"Welcome to"',
    description: "Searches the printable bytes shown in the Strings tab.",
  },
  {
    title: "Scoped plain text",
    query: 'in:strings,json "Welcome"',
    description: "in: restricts where plain terms and /regex/ are searched.",
  },
  {
    title: "JSON key or value",
    query: "json:health",
    description: "Searches every key and scalar value in the JSON view.",
  },
  {
    title: "Regex in JSON",
    query: "json:/^minecraft:/",
    description: "Regular expressions work in strings:, json:, and hex:.",
  },
  {
    title: "Hex byte pattern",
    query: "hex:1a 02 ?? ff",
    description: "?? matches any byte, a? / ?f match a nibble; contiguous 1a02ff works too.",
  },
  {
    title: "Hex text bytes",
    query: 'hex:"minecraft:brand"',
    description: "Quoted text searches its ASCII/UTF-8 bytes case-insensitively.",
  },
  {
    title: "Hex regex",
    query: "hex:/\\x1a.{2}\\xff/c",
    description: "Regex over raw latin1 bytes; use \\xNN escapes for non-printable bytes.",
  },
  {
    title: "Either / or",
    query: "packet:chat_message OR packet:system_chat",
    description: "OR (uppercase) has lower precedence than AND; use ( ) to group.",
  },
  {
    title: "Groups + negation",
    query: "(packet:*chunk* OR packet:update_light) -dir:out",
    description: "Parentheses combine AND/OR/NOT; NOT > AND > OR.",
  },
];

export function buildFiltersExport(rules: readonly FilterRule[]): string {
  return `${JSON.stringify(
    {
      format: FILTERS_EXPORT_FORMAT,
      exportedAt: new Date().toISOString(),
      filters: rules.map(stripRuleForExport),
    },
    null,
    2,
  )}\n`;
}

export function parseFiltersImport(
  text: string,
): { ok: true; rules: FilterRuleInput[] } | { ok: false; message: string } {
  const trimmed = text.trim();
  if (!trimmed) return { ok: false, message: "Paste exported filters JSON first." };
  let data: unknown;
  try {
    data = JSON.parse(trimmed);
  } catch {
    return { ok: false, message: "That is not valid JSON. Paste the output of Copy JSON." };
  }
  let list: unknown;
  if (Array.isArray(data)) {
    list = data;
  } else if (typeof data === "object" && data !== null) {
    const record = data as Record<string, unknown>;
    if (typeof record.format === "string" && record.format !== FILTERS_EXPORT_FORMAT) {
      return {
        ok: false,
        message: `Unsupported filters format “${record.format}”. Expected ${FILTERS_EXPORT_FORMAT}.`,
      };
    }
    list = record.filters;
  }
  if (!Array.isArray(list)) {
    return { ok: false, message: "No filters list was found in the JSON." };
  }
  if (list.length === 0) {
    return { ok: false, message: "The import did not contain any filters." };
  }
  if (list.length > MAX_FILTERS * 4) {
    return { ok: false, message: "The import contains too many entries." };
  }
  const rules: FilterRuleInput[] = [];
  for (let index = 0; index < list.length; index += 1) {
    const parsed = readFilterRuleInput(list[index]);
    if (!parsed) return { ok: false, message: `Item ${index + 1} is not a valid filter.` };
    rules.push(parsed);
  }
  return { ok: true, rules };
}
