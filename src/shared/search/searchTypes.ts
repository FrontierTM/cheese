import type {
  ContentView,
  PacketDirection,
  PacketProvenanceKind,
  ProtocolState,
} from "@shared/contracts/models";

/**
 * GitHub-style search query language shared by the renderer (instant metadata
 * filtering, syntax highlighting, chips, autocomplete) and the main process
 * (content search over raw payloads and decoded data, alerts, rule evaluation).
 *
 * Syntax summary:
 * - whitespace = implicit AND; `AND`, `OR`, `NOT` (uppercase only) and `-` (prefix)
 * - `( ... )` groups; precedence NOT > AND > OR
 * - `"quoted text"`, `/regex/flags`
 * - qualifiers: packet:, channel:, id:, dir:, state:, origin:, session:,
 *   version:, size:, in:, strings:, json:, hex:
 */

export const MAX_QUERY_LENGTH = 2000;
export const MAX_REGEX_LENGTH = 256;

export type TextScope = "meta" | ContentView;
export const TEXT_SCOPES: readonly TextScope[] = ["meta", "strings", "json", "hex"];

export type StringMatcher =
  | { type: "literal"; value: string; lower: string }
  | { type: "glob"; pattern: string; lower: string; regex: RegExp }
  | { type: "regex"; regex: RegExp; source: string; flags: string };

/** Inclusive byte range used for packet ids, sessions, and payload sizes. */
export interface NumberRange {
  min: number;
  max: number;
}

export interface HexByteToken {
  /** Matched byte value with wildcard nibbles zeroed. */
  value: number;
  /** Bit mask of constrained nibbles: 0xff exact, 0xf0 high nibble, 0x0f low nibble, 0x00 any. */
  mask: number;
}

export type HexPatternSpec =
  | { type: "bytes"; bytes: HexByteToken[]; source: string }
  | { type: "text"; text: string }
  | { type: "regex"; regex: RegExp; source: string; flags: string };

export type QueryLeaf =
  | { kind: "text"; matcher: StringMatcher }
  | { kind: "packet"; matchers: StringMatcher[] }
  | { kind: "channel"; matchers: StringMatcher[] }
  | { kind: "id"; ranges: NumberRange[] }
  | { kind: "dir"; directions: PacketDirection[] }
  | { kind: "state"; states: ProtocolState[] }
  | { kind: "origin"; provenances: PacketProvenanceKind[] }
  | { kind: "session"; ranges: NumberRange[] }
  | { kind: "version"; matchers: StringMatcher[] }
  | { kind: "size"; ranges: NumberRange[] }
  | { kind: "in"; scopes: TextScope[] }
  | { kind: "strings"; matcher: StringMatcher }
  | { kind: "json"; matcher: StringMatcher }
  | { kind: "hex"; pattern: HexPatternSpec };

export type QueryNode =
  | { kind: "and"; children: QueryNode[] }
  | { kind: "or"; children: QueryNode[] }
  | { kind: "not"; child: QueryNode }
  | { kind: "leaf"; leaf: QueryLeaf };

export type QueryHighlightKind =
  | "filter"
  | "value"
  | "string"
  | "regex"
  | "hex"
  | "operator"
  | "negation"
  | "paren"
  | "text"
  | "error";

export interface QueryHighlight {
  start: number;
  end: number;
  kind: QueryHighlightKind;
}

/** A parsed leaf token shown as a removable chip below the search box. */
export interface QueryChip {
  start: number;
  end: number;
  label: string;
  /** True for qualifier leaves (packet:, dir:, ...), false for plain text/regex. */
  filter: boolean;
}

export type QueryDiagnosticKind = "incomplete" | "error" | "hint";

export interface QueryDiagnostic {
  kind: QueryDiagnosticKind;
  message: string;
  start: number;
  end: number;
}

export interface ParsedSearchQuery {
  raw: string;
  ast: QueryNode | null;
  diagnostics: QueryDiagnostic[];
  highlights: QueryHighlight[];
  chips: QueryChip[];
  /** Scopes applied to plain text/regex terms (defaults to `["meta"]`). */
  textScopes: TextScope[];
  /** Content tabs most relevant to this query, in order of appearance. */
  preferredViews: ContentView[];
  /** True when evaluation needs payload content (main-process search). */
  requiresContent: boolean;
  hasTextLeaves: boolean;
  hasContentLeaves: boolean;
  hasInQualifier: boolean;
  active: boolean;
}

export type QualifierKey =
  | "packet"
  | "channel"
  | "id"
  | "dir"
  | "state"
  | "origin"
  | "session"
  | "version"
  | "size"
  | "in"
  | "strings"
  | "json"
  | "hex";

export const QUALIFIER_HELP: Record<QualifierKey, string> = {
  packet: "Packet name — supports * and ? wildcards, quotes, or /regex/",
  channel: "Custom payload channel — minecraft:brand, mymod:*, or /regex/",
  id: "Packet id — hex (0x1A) or decimal (26), ranges like 0x00..0x10",
  dir: "Direction — in / incoming or out / outgoing",
  state: "Protocol state — handshake, status, login, configuration, play",
  origin: "Packet origin — relayed, generated, rewritten, or proxy (both)",
  session: "Session id — number or range like 1..4",
  version: "Minecraft version — exact, 1.20.* wildcard, or /regex/",
  size: "Payload size in bytes — >1kb, <64b, 64..512, 1kb..4mb",
  in: "Where plain terms are searched — strings, json, hex, meta, or all",
  strings: 'Text in the Strings view — substring, "quoted phrase", or /regex/',
  json: "Keys and values in the JSON view — substring or /regex/",
  hex: 'Raw bytes — 1a 02 ?? ff, "ASCII text", or /regex/',
};

const QUALIFIER_ALIASES: Record<string, QualifierKey> = {
  packet: "packet",
  name: "packet",
  packet_name: "packet",
  channel: "channel",
  payload: "channel",
  payload_channel: "channel",
  id: "id",
  packet_id: "id",
  dir: "dir",
  direction: "dir",
  state: "state",
  phase: "state",
  origin: "origin",
  provenance: "origin",
  session: "session",
  version: "version",
  size: "size",
  len: "size",
  length: "size",
  in: "in",
  strings: "strings",
  string: "strings",
  json: "json",
  hex: "hex",
};

export const QUALIFIER_KEYS = Object.keys(QUALIFIER_ALIASES);

export function resolveQualifierKey(raw: string): QualifierKey | undefined {
  return QUALIFIER_ALIASES[raw.toLowerCase()];
}
