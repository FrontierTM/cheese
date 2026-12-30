import type { PacketDirection, ProtocolState } from "@shared/contracts/models";
import { compileGlobRegex } from "@shared/text/glob";
import { isSupportedVersion } from "./catalog";
import {
  getPacketSyntax,
  type PacketSchemaField,
  type PacketSchemaNode,
  type PacketSyntaxError,
  type PacketSyntaxResult,
} from "./packetSyntax";
import { readPacketMappings } from "./packetTypes";

const PROTOCOL_STATES: readonly ProtocolState[] = [
  "handshaking",
  "status",
  "login",
  "configuration",
  "play",
];
const PACKET_DIRECTIONS: readonly PacketDirection[] = ["outgoing", "incoming"];
const STATE_SORT_ORDER: Record<ProtocolState, number> = {
  play: 0,
  configuration: 1,
  login: 2,
  status: 3,
  handshaking: 4,
};
const DIRECTION_SORT_ORDER: Record<PacketDirection, number> = {
  outgoing: 0,
  incoming: 1,
};
const MAX_MATCHES_PER_CATEGORY = 10;

export interface PacketSyntaxSearchInput {
  version: string;
  query?: string;
  field?: string;
  type?: string;
  enumValue?: string;
  state?: ProtocolState;
  direction?: PacketDirection;
  limit?: number;
  offset?: number;
}

export interface PacketSyntaxSearchField {
  path: string;
  type: string;
  presence: PacketSchemaField["presence"];
}

export interface PacketSyntaxSearchType {
  path: string;
  type: string;
}

export interface PacketSyntaxSearchEnumValue {
  path: string;
  key: string;
  value: string;
}

export interface PacketSyntaxSearchHit {
  name: string;
  state: ProtocolState;
  direction: PacketDirection;
  packetId: number;
  fieldCount: number;
  matches: {
    packetName: boolean;
    fields: PacketSyntaxSearchField[];
    types: PacketSyntaxSearchType[];
    enumValues: PacketSyntaxSearchEnumValue[];
  };
}

export interface PacketSyntaxSearchResult {
  version: string;
  filters: {
    query: string | null;
    field: string | null;
    type: string | null;
    enumValue: string | null;
    state: ProtocolState | null;
    direction: PacketDirection | null;
    limit: number;
    offset: number;
  };
  total: number;
  count: number;
  limit: number;
  offset: number;
  packets: PacketSyntaxSearchHit[];
  notes: string[];
}

export type PacketSyntaxSearchLookup =
  { ok: true; result: PacketSyntaxSearchResult } | { ok: false; error: PacketSyntaxError };

interface IndexedEnumValue extends PacketSyntaxSearchEnumValue {}

interface IndexedField {
  path: string;
  name: string;
  typeText: string;
  presence: PacketSchemaField["presence"];
  typeTerms: string[];
  schemaKinds: string[];
  enumValues: IndexedEnumValue[];
}

interface IndexedPacket {
  syntax: PacketSyntaxResult;
  fields: IndexedField[];
}

function joinFieldPath(prefix: string, segment: string): string {
  if (!prefix) return segment;
  if (segment.startsWith("[")) return `${prefix}${segment}`;
  if (segment.startsWith("{")) return `${prefix}${segment}`;
  return `${prefix}.${segment}`;
}

function collectTypeTerms(schema: PacketSchemaNode, into: Set<string>, kinds: Set<string>): void {
  kinds.add(schema.kind);
  switch (schema.kind) {
    case "primitive":
      into.add(schema.name);
      break;
    case "named":
      into.add(schema.name);
      break;
    case "container":
      for (const field of schema.fields) collectTypeTerms(field.schema, into, kinds);
      break;
    case "array":
      into.add("array");
      collectTypeTerms(schema.of, into, kinds);
      break;
    case "switch":
      into.add("switch");
      for (const value of Object.values(schema.cases)) collectTypeTerms(value, into, kinds);
      if (schema.default) collectTypeTerms(schema.default, into, kinds);
      break;
    case "option":
      into.add("option");
      into.add("optional");
      collectTypeTerms(schema.of, into, kinds);
      break;
    case "mapper":
      into.add("mapper");
      into.add("enum");
      collectTypeTerms(schema.type, into, kinds);
      break;
    case "bitfield":
      into.add("bitfield");
      into.add("bits");
      break;
    case "buffer":
      into.add("buffer");
      into.add("bytes");
      break;
    case "void":
      into.add("void");
      break;
    case "raw":
      into.add("raw");
      break;
  }
}

function collectMappers(
  schema: PacketSchemaNode,
  path: string,
  into: IndexedEnumValue[],
  isRoot: boolean,
): void {
  switch (schema.kind) {
    case "mapper":
      for (const [key, value] of Object.entries(schema.mappings)) {
        into.push({ path, key, value });
      }
      collectMappers(schema.type, path, into, false);
      break;
    case "container":
      if (!isRoot) return;
      break;
    case "array":
      collectMappers(schema.of, `${path}[]`, into, false);
      break;
    case "switch":
      for (const [key, value] of Object.entries(schema.cases)) {
        collectMappers(value, `${path}{${key}}`, into, false);
      }
      if (schema.default) collectMappers(schema.default, `${path}{default}`, into, false);
      break;
    case "option":
      collectMappers(schema.of, `${path}?`, into, false);
      break;
    default:
      break;
  }
}

function indexField(
  field: PacketSchemaField,
  fallbackName: string,
  path: string,
  into: IndexedField[],
): void {
  const name = field.name ?? fallbackName;
  const terms = new Set<string>();
  const kinds = new Set<string>();
  collectTypeTerms(field.schema, terms, kinds);
  const enumValues: IndexedEnumValue[] = [];
  collectMappers(field.schema, path, enumValues, true);
  into.push({
    path,
    name,
    typeText: field.type,
    presence: field.presence,
    typeTerms: [...terms],
    schemaKinds: [...kinds],
    enumValues,
  });

  const indexSchema = (schema: PacketSchemaNode, schemaPath: string): void => {
    switch (schema.kind) {
      case "container":
        schema.fields.forEach((child, index) => {
          const childName = child.name ?? `#${index}`;
          const childPath = joinFieldPath(schemaPath, childName);
          indexField(child, `#${index}`, childPath, into);
        });
        break;
      case "switch":
        for (const [key, value] of Object.entries(schema.cases)) {
          indexSchema(value, joinFieldPath(schemaPath, `{${key}}`));
        }
        if (schema.default) indexSchema(schema.default, joinFieldPath(schemaPath, "{default}"));
        break;
      case "array":
        indexSchema(schema.of, `${schemaPath}[]`);
        break;
      case "option":
        indexSchema(schema.of, `${schemaPath}?`);
        break;
      default:
        break;
    }
  };
  indexSchema(field.schema, path);
}

function indexPacketSyntax(syntax: PacketSyntaxResult): IndexedPacket {
  const fields: IndexedField[] = [];
  syntax.fields.forEach((field, index) => {
    const path = field.name ?? `#${index}`;
    indexField(field, `#${index}`, path, fields);
  });
  return { syntax, fields };
}

function compileMatcher(pattern: string | undefined): ((text: string) => boolean) | null {
  const trimmed = pattern?.trim();
  if (!trimmed) return null;
  if (/[*?]/.test(trimmed)) {
    const regex = compileGlobRegex(trimmed);
    if (!regex) return () => false;
    return (text) => regex.test(text);
  }
  const lower = trimmed.toLowerCase();
  return (text) => text.toLowerCase().includes(lower);
}

function matchesAny(matcher: (text: string) => boolean, values: readonly string[]): boolean {
  return values.some((value) => matcher(value));
}

function fieldFieldCandidates(field: IndexedField): string[] {
  const compactPath = field.path.replaceAll("[]", "");
  return compactPath === field.path
    ? [field.path, field.name]
    : [field.path, compactPath, field.name];
}

function fieldTypeCandidates(field: IndexedField): string[] {
  return [field.typeText, ...field.typeTerms, ...field.schemaKinds];
}

function enumCandidates(entry: IndexedEnumValue): string[] {
  return [entry.key, entry.value, `${entry.key}=${entry.value}`];
}

function matchesEnumMatcher(matcher: (text: string) => boolean, entry: IndexedEnumValue): boolean {
  return matchesAny(matcher, enumCandidates(entry));
}

function scoreHit(packet: IndexedPacket, query: string | null): number {
  if (!query) return 0;
  const needle = query.trim().toLowerCase();
  if (!needle) return 0;
  const hasGlob = /[*?]/.test(needle);
  if (!hasGlob) {
    if (packet.syntax.name.toLowerCase() === needle) return 100;
    if (packet.syntax.name.toLowerCase().startsWith(needle)) return 80;
    if (packet.syntax.name.toLowerCase().includes(needle)) return 60;
  }
  let score = 0;
  for (const field of packet.fields) {
    if (hasGlob) {
      score += 1;
      continue;
    }
    if (field.name.toLowerCase() === needle) score = Math.max(score, 50);
    else if (field.name.toLowerCase().includes(needle)) score = Math.max(score, 35);
    if (field.typeTerms.some((term) => term.toLowerCase() === needle)) {
      score = Math.max(score, 45);
    }
    if (field.enumValues.some((entry) => entry.value.toLowerCase() === needle)) {
      score = Math.max(score, 40);
    }
  }
  return score;
}

function capMatches<T>(items: T[]): T[] {
  return items.slice(0, MAX_MATCHES_PER_CATEGORY);
}

function searchIndexedPacket(
  packet: IndexedPacket,
  criteria: {
    queryMatcher: ((text: string) => boolean) | null;
    fieldMatcher: ((text: string) => boolean) | null;
    typeMatcher: ((text: string) => boolean) | null;
    enumMatcher: ((text: string) => boolean) | null;
  },
): PacketSyntaxSearchHit | null {
  const { queryMatcher, fieldMatcher, typeMatcher, enumMatcher } = criteria;
  const packetNameMatch = queryMatcher ? queryMatcher(packet.syntax.name) : false;

  const matchedFields: PacketSyntaxSearchField[] = [];
  const matchedTypes: PacketSyntaxSearchType[] = [];
  const matchedEnumValues: PacketSyntaxSearchEnumValue[] = [];
  const fieldSeen = new Set<string>();
  const typeSeen = new Set<string>();
  const enumSeen = new Set<string>();

  const addField = (field: IndexedField): void => {
    const key = `${field.path}\u0000${field.typeText}`;
    if (fieldSeen.has(key)) return;
    fieldSeen.add(key);
    matchedFields.push({ path: field.path, type: field.typeText, presence: field.presence });
  };
  const addType = (field: IndexedField): void => {
    const key = `${field.path}\u0000${field.typeText}`;
    if (typeSeen.has(key)) return;
    typeSeen.add(key);
    matchedTypes.push({ path: field.path, type: field.typeText });
  };
  const addEnum = (entry: IndexedEnumValue): void => {
    const key = `${entry.path}\u0000${entry.key}\u0000${entry.value}`;
    if (enumSeen.has(key)) return;
    enumSeen.add(key);
    matchedEnumValues.push({ path: entry.path, key: entry.key, value: entry.value });
  };

  let fieldCriterionMatched = fieldMatcher === null;
  let typeCriterionMatched = typeMatcher === null;
  let enumCriterionMatched = enumMatcher === null;
  let queryMatched = queryMatcher === null || packetNameMatch;

  for (const field of packet.fields) {
    const fieldMatch = fieldMatcher ? matchesAny(fieldMatcher, fieldFieldCandidates(field)) : false;
    const typeMatch = typeMatcher ? matchesAny(typeMatcher, fieldTypeCandidates(field)) : false;
    const enumMatchesForField = enumMatcher
      ? field.enumValues.filter((entry) => matchesEnumMatcher(enumMatcher, entry))
      : [];
    const queryFieldMatch = queryMatcher
      ? matchesAny(queryMatcher, fieldFieldCandidates(field))
      : false;
    const queryTypeMatch = queryMatcher
      ? matchesAny(queryMatcher, fieldTypeCandidates(field))
      : false;
    const queryEnumMatches = queryMatcher
      ? field.enumValues.filter((entry) => matchesEnumMatcher(queryMatcher, entry))
      : [];

    if (fieldMatch) {
      fieldCriterionMatched = true;
      addField(field);
    }
    if (typeMatch) {
      typeCriterionMatched = true;
      addType(field);
    }
    if (enumMatchesForField.length > 0) {
      enumCriterionMatched = true;
      for (const entry of enumMatchesForField) addEnum(entry);
    }
    if (queryFieldMatch) {
      queryMatched = true;
      addField(field);
    }
    if (queryTypeMatch) {
      queryMatched = true;
      addType(field);
    }
    if (queryEnumMatches.length > 0) {
      queryMatched = true;
      for (const entry of queryEnumMatches) addEnum(entry);
    }
  }

  if (!fieldCriterionMatched || !typeCriterionMatched || !enumCriterionMatched || !queryMatched) {
    return null;
  }

  return {
    name: packet.syntax.name,
    state: packet.syntax.state,
    direction: packet.syntax.direction,
    packetId: packet.syntax.packetId,
    fieldCount: packet.syntax.fields.length,
    matches: {
      packetName: packetNameMatch,
      fields: capMatches(matchedFields),
      types: capMatches(matchedTypes),
      enumValues: capMatches(matchedEnumValues),
    },
  };
}

export function searchPacketSyntax(input: PacketSyntaxSearchInput): PacketSyntaxSearchLookup {
  if (!isSupportedVersion(input.version)) {
    return {
      ok: false,
      error: {
        code: "invalid_version",
        message: `Unsupported Minecraft version "${input.version}".`,
        hint: "Call get_catalog for the supported version labels.",
      },
    };
  }
  const limit = Math.min(200, Math.max(1, Math.trunc(input.limit ?? 50)));
  const offset = Math.max(0, Math.trunc(input.offset ?? 0));
  const query = input.query?.trim() || null;
  const field = input.field?.trim() || null;
  const type = input.type?.trim() || null;
  const enumValue = input.enumValue?.trim() || null;
  const state = input.state ?? null;
  const direction = input.direction ?? null;
  const criteria = {
    queryMatcher: compileMatcher(query ?? undefined),
    fieldMatcher: compileMatcher(field ?? undefined),
    typeMatcher: compileMatcher(type ?? undefined),
    enumMatcher: compileMatcher(enumValue ?? undefined),
  };
  const states = state ? [state] : PROTOCOL_STATES;
  const directions = direction ? [direction] : PACKET_DIRECTIONS;
  const hits: Array<{ hit: PacketSyntaxSearchHit; score: number }> = [];

  for (const currentState of states) {
    for (const currentDirection of directions) {
      for (const mapping of readPacketMappings(input.version, currentState, currentDirection)) {
        const syntaxLookup = getPacketSyntax({
          version: input.version,
          state: currentState,
          direction: currentDirection,
          name: mapping.name,
        });
        if (!syntaxLookup.ok) continue;
        const indexed = indexPacketSyntax(syntaxLookup.syntax);
        const hit = searchIndexedPacket(indexed, criteria);
        if (!hit) continue;
        hits.push({ hit, score: scoreHit(indexed, query) });
      }
    }
  }

  hits.sort(
    (left, right) =>
      right.score - left.score ||
      STATE_SORT_ORDER[left.hit.state] - STATE_SORT_ORDER[right.hit.state] ||
      DIRECTION_SORT_ORDER[left.hit.direction] - DIRECTION_SORT_ORDER[right.hit.direction] ||
      left.hit.packetId - right.hit.packetId ||
      left.hit.name.localeCompare(right.hit.name),
  );

  const packets = hits.slice(offset, offset + limit).map((entry) => entry.hit);
  return {
    ok: true,
    result: {
      version: input.version,
      filters: {
        query,
        field,
        type,
        enumValue,
        state,
        direction,
        limit,
        offset,
      },
      total: hits.length,
      count: packets.length,
      limit,
      offset,
      packets,
      notes: [
        "Text filters are case-insensitive substrings or * / ? globs; multiple text filters are ANDed.",
        "Search inspects packet names plus top-level and inline nested fields (including inline mapper values); named referenced types are not expanded. Match lists per category are capped at 10 entries.",
      ],
    },
  };
}
