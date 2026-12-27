import {
  MAX_QUERY_LENGTH,
  MAX_REGEX_LENGTH,
  QUALIFIER_HELP,
  type QualifierKey,
  TEXT_SCOPES,
} from "@shared/search";

const SEARCH_EXAMPLES = [
  { query: "packet:map_chunk", description: "Exact packet name." },
  {
    query: "packet:*chunk* dir:in state:play",
    description: "Glob packet name, incoming, play state.",
  },
  { query: "channel:minecraft:brand", description: "Custom payload channel." },
  { query: 'json:"health"', description: "Text inside decoded JSON keys or values." },
  { query: "hex:1a 02 ?? ff", description: "Raw payload bytes with wildcards." },
  { query: "size:>16kb", description: "Payload size comparison." },
  {
    query: "session:1..4 (-origin:relayed OR version:1.20.*)",
    description: "Ranges, grouping, NOT, OR, wildcards.",
  },
  { query: "/keep.?alive/i in:meta", description: "Regex searched across metadata." },
];

export const SEARCH_LANGUAGE = {
  maxQueryLength: MAX_QUERY_LENGTH,
  maxRegexLength: MAX_REGEX_LENGTH,
  booleanOperators: [
    "Whitespace between terms is implicit AND.",
    "AND, OR, NOT (uppercase only); prefix - negates a term.",
    "Parentheses group expressions. Precedence: NOT > AND > OR.",
  ],
  textMatchers: [
    'Bare terms and "quoted phrases" are case-insensitive substring searches (metadata by default; use in: to widen).',
    "/regex/flags supports i, m, s and g-style patterns (global is implicit for scanning).",
    "Qualifier values accept literals, * and ? wildcards, quoted strings, or /regex/.",
  ],
  scopes: TEXT_SCOPES,
  qualifiers: Object.fromEntries(
    (Object.keys(QUALIFIER_HELP) as QualifierKey[]).map((key) => [key, QUALIFIER_HELP[key]]),
  ),
  aliases: {
    name: "packet",
    packet_name: "packet",
    payload: "channel",
    payload_channel: "channel",
    packet_id: "id",
    direction: "dir",
    phase: "state",
    provenance: "origin",
    len: "size",
    length: "size",
    string: "strings",
  },
  examples: SEARCH_EXAMPLES,
};

export function buildSearchSyntaxMarkdown(): string {
  const lines: string[] = [
    "# Cheese packet search syntax",
    "",
    "Search combines metadata qualifiers with payload content inside raw bytes and decoded JSON.",
    `Queries are limited to ${MAX_QUERY_LENGTH.toLocaleString("en-US")} characters.`,
    "",
    "## Operators",
    "",
    ...SEARCH_LANGUAGE.booleanOperators.map((line) => `- ${line}`),
    "",
    "## Qualifiers",
    "",
  ];
  for (const [key, help] of Object.entries(SEARCH_LANGUAGE.qualifiers)) {
    lines.push(`- \`${key}:\` — ${help}`);
  }
  lines.push("", "## Plain-text scopes (`in:`)", "");
  lines.push(
    "- `meta` (default) — packet name, channel, version, state, direction, origin, session, id.",
  );
  lines.push("- `strings` — printable strings view of the payload.");
  lines.push("- `json` — keys and values in the sanitised decoded JSON.");
  lines.push("- `hex` — raw payload bytes rendered as text.");
  lines.push("- `all` — meta + strings + json + hex.");
  lines.push("", "## Examples", "");
  for (const example of SEARCH_EXAMPLES) {
    lines.push(`- \`${example.query}\` — ${example.description}`);
  }
  lines.push("");
  return lines.join("\n");
}
