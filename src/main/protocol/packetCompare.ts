import { isDeepStrictEqual } from "node:util";
import type { PacketDirection, ProtocolState } from "@shared/contracts/models";
import {
  describePacketSchema,
  getPacketSyntax,
  type PacketSchemaField,
  type PacketSchemaNode,
  type PacketSyntaxError,
  type PacketSyntaxResult,
} from "./packetSyntax";

export interface PacketCompareInput {
  fromVersion: string;
  toVersion: string;
  state: ProtocolState;
  direction: PacketDirection;
  name: string;
}

export interface PacketCompareSide {
  version: string;
  found: boolean;
  name: string | null;
  packetId: number | null;
  fieldCount: number;
  error?: PacketSyntaxError;
}

export type PacketFieldEntry = PacketSchemaField & { index: number; name: string };

export interface PacketFieldRename {
  fromIndex: number;
  toIndex: number;
  from: string;
  to: string;
  presence: PacketSchemaField["presence"];
  type: string;
  schema: PacketSchemaNode;
}

export type PacketFieldChangeKind = "index" | "presence" | "type" | "schema";

export interface PacketFieldChange {
  name: string;
  changes: PacketFieldChangeKind[];
  from: PacketFieldEntry;
  to: PacketFieldEntry;
}

export interface PacketMappingDelta {
  path: string;
  added: Array<{ key: string; value: string }>;
  removed: Array<{ key: string; value: string }>;
  changed: Array<{ key: string; from: string; to: string }>;
}

export interface PacketReferencedTypeEntry {
  name: string;
  type: string;
  schema: PacketSchemaNode;
}

export interface PacketReferencedTypeChange {
  name: string;
  fromType: string;
  toType: string;
  fromSchema: PacketSchemaNode;
  toSchema: PacketSchemaNode;
}

export interface PacketCompareResult {
  name: string;
  state: ProtocolState;
  direction: PacketDirection;
  from: PacketCompareSide;
  to: PacketCompareSide;
  status: "added" | "removed" | "unchanged" | "changed";
  same: boolean;
  packetId: { from: number | null; to: number | null; changed: boolean };
  fields: {
    added: PacketFieldEntry[];
    removed: PacketFieldEntry[];
    renamed: PacketFieldRename[];
    changed: PacketFieldChange[];
    orderChanged: boolean;
    fromOrder: string[];
    toOrder: string[];
  };
  mappingChanges: PacketMappingDelta[];
  referencedTypes: {
    added: PacketReferencedTypeEntry[];
    removed: PacketReferencedTypeEntry[];
    changed: PacketReferencedTypeChange[];
  };
  example: {
    from: Record<string, unknown> | null;
    to: Record<string, unknown> | null;
  };
  summary: string[];
  notes: string[];
}

export type PacketCompareLookup =
  { ok: true; comparison: PacketCompareResult } | { ok: false; error: PacketSyntaxError };

interface FieldDiff {
  added: PacketFieldEntry[];
  removed: PacketFieldEntry[];
  renamed: PacketFieldRename[];
  changed: PacketFieldChange[];
  orderChanged: boolean;
  fromOrder: string[];
  toOrder: string[];
}

function fieldLabel(field: PacketSchemaField, index: number): string {
  return field.name ?? `#${index}`;
}

function fieldEntries(fields: readonly PacketSchemaField[]): PacketFieldEntry[] {
  return fields.map((field, index) => ({
    ...field,
    index,
    name: fieldLabel(field, index),
  }));
}

function splitByKey(entries: readonly PacketFieldEntry[]): Map<string, PacketFieldEntry> {
  return new Map(entries.map((entry) => [entry.name, entry]));
}

function pairRenames(
  removed: PacketFieldEntry[],
  added: PacketFieldEntry[],
): { renamed: PacketFieldRename[]; removed: PacketFieldEntry[]; added: PacketFieldEntry[] } {
  const renamed: PacketFieldRename[] = [];
  const remainingRemoved = [...removed];
  const remainingAdded = [...added];

  const pair = (removedEntry: PacketFieldEntry, addedEntry: PacketFieldEntry) => {
    renamed.push({
      fromIndex: removedEntry.index,
      toIndex: addedEntry.index,
      from: removedEntry.name,
      to: addedEntry.name,
      presence: addedEntry.presence,
      type: addedEntry.type,
      schema: addedEntry.schema,
    });
    const removedAt = remainingRemoved.indexOf(removedEntry);
    if (removedAt >= 0) remainingRemoved.splice(removedAt, 1);
    const addedAt = remainingAdded.indexOf(addedEntry);
    if (addedAt >= 0) remainingAdded.splice(addedAt, 1);
  };

  // Strongest signal: same position and identical schema.
  for (const removedEntry of [...remainingRemoved]) {
    const addedEntry = remainingAdded.find(
      (entry) =>
        entry.index === removedEntry.index && isDeepStrictEqual(entry.schema, removedEntry.schema),
    );
    if (addedEntry) pair(removedEntry, addedEntry);
  }

  // Otherwise pair a unique schema match across the two field lists.
  for (const removedEntry of [...remainingRemoved]) {
    const addedMatches = remainingAdded.filter((entry) =>
      isDeepStrictEqual(entry.schema, removedEntry.schema),
    );
    if (addedMatches.length !== 1) continue;
    const addedEntry = addedMatches[0];
    if (!addedEntry) continue;
    const removedMatches = remainingRemoved.filter((entry) =>
      isDeepStrictEqual(entry.schema, addedEntry.schema),
    );
    if (removedMatches.length === 1) pair(removedEntry, addedEntry);
  }

  renamed.sort((left, right) => left.fromIndex - right.fromIndex || left.toIndex - right.toIndex);
  return { renamed, removed: remainingRemoved, added: remainingAdded };
}

export function diffPacketFields(
  fromFields: readonly PacketSchemaField[],
  toFields: readonly PacketSchemaField[],
): FieldDiff {
  const fromEntries = fieldEntries(fromFields);
  const toEntries = fieldEntries(toFields);
  const fromByKey = splitByKey(fromEntries);
  const toByKey = splitByKey(toEntries);

  const rawRemoved = fromEntries.filter((entry) => !toByKey.has(entry.name));
  const rawAdded = toEntries.filter((entry) => !fromByKey.has(entry.name));
  const { renamed, removed, added } = pairRenames(rawRemoved, rawAdded);

  const changed: PacketFieldChange[] = [];
  for (const fromEntry of fromEntries) {
    const toEntry = toByKey.get(fromEntry.name);
    if (!toEntry) continue;
    const changes: PacketFieldChangeKind[] = [];
    if (fromEntry.index !== toEntry.index) changes.push("index");
    if (fromEntry.presence !== toEntry.presence) changes.push("presence");
    if (fromEntry.type !== toEntry.type) changes.push("type");
    if (!isDeepStrictEqual(fromEntry.schema, toEntry.schema)) changes.push("schema");
    if (changes.length > 0)
      changed.push({ name: fromEntry.name, changes, from: fromEntry, to: toEntry });
  }

  const fromCommonOrder = fromEntries
    .filter((entry) => toByKey.has(entry.name))
    .map((entry) => entry.name);
  const toCommonOrder = toEntries
    .filter((entry) => fromByKey.has(entry.name))
    .map((entry) => entry.name);
  const orderChanged = !isDeepStrictEqual(fromCommonOrder, toCommonOrder);

  return {
    added,
    removed,
    renamed,
    changed,
    orderChanged,
    fromOrder: fromEntries.map((entry) => entry.name),
    toOrder: toEntries.map((entry) => entry.name),
  };
}

function joinPath(prefix: string, segment: string): string {
  return prefix ? `${prefix}.${segment}` : segment;
}

function collectMappers(
  schema: PacketSchemaNode,
  path: string,
  into: Map<string, Record<string, string>>,
): void {
  switch (schema.kind) {
    case "mapper":
      into.set(path, schema.mappings);
      collectMappers(schema.type, `${path}<value>`, into);
      break;
    case "container":
      schema.fields.forEach((field, index) => {
        collectMappers(field.schema, joinPath(path, field.name ?? `#${index}`), into);
      });
      break;
    case "array":
      collectMappers(schema.of, `${path}[]`, into);
      break;
    case "switch":
      for (const [key, value] of Object.entries(schema.cases)) {
        collectMappers(value, `${path}{${key}}`, into);
      }
      if (schema.default) collectMappers(schema.default, `${path}{default}`, into);
      break;
    case "option":
      collectMappers(schema.of, `${path}?`, into);
      break;
    default:
      break;
  }
}

function collectSyntaxMappers(syntax: PacketSyntaxResult): Map<string, Record<string, string>> {
  const mappers = new Map<string, Record<string, string>>();
  syntax.fields.forEach((field, index) => {
    collectMappers(field.schema, field.name ?? `#${index}`, mappers);
  });
  for (const [name, schema] of Object.entries(syntax.referencedTypes)) {
    collectMappers(schema, `types.${name}`, mappers);
  }
  return mappers;
}

function remapRenamedPath(path: string, renames: readonly PacketFieldRename[]): string {
  for (const rename of renames) {
    if (path === rename.from) return rename.to;
    if (
      path.startsWith(`${rename.from}.`) ||
      path.startsWith(`${rename.from}[`) ||
      path.startsWith(`${rename.from}{`)
    ) {
      return `${rename.to}${path.slice(rename.from.length)}`;
    }
  }
  return path;
}

function sortMappingKeys(keys: Iterable<string>): string[] {
  return [...keys].sort((left, right) => {
    const leftNumber = /^-?\d+$/.test(left) ? Number(left) : null;
    const rightNumber = /^-?\d+$/.test(right) ? Number(right) : null;
    if (leftNumber !== null && rightNumber !== null) return leftNumber - rightNumber;
    if (leftNumber !== null) return -1;
    if (rightNumber !== null) return 1;
    return left.localeCompare(right);
  });
}

function diffMappers(
  fromMappers: Map<string, Record<string, string>>,
  toMappers: Map<string, Record<string, string>>,
): PacketMappingDelta[] {
  const paths = new Set([...fromMappers.keys(), ...toMappers.keys()]);
  const changes: PacketMappingDelta[] = [];
  for (const path of [...paths].sort()) {
    const from = fromMappers.get(path) ?? {};
    const to = toMappers.get(path) ?? {};
    const keys = new Set([...Object.keys(from), ...Object.keys(to)]);
    const added: PacketMappingDelta["added"] = [];
    const removed: PacketMappingDelta["removed"] = [];
    const changed: PacketMappingDelta["changed"] = [];
    for (const key of sortMappingKeys(keys)) {
      const hasFrom = Object.hasOwn(from, key);
      const hasTo = Object.hasOwn(to, key);
      if (hasTo && !hasFrom) {
        added.push({ key, value: to[key] ?? "" });
      } else if (hasFrom && !hasTo) {
        removed.push({ key, value: from[key] ?? "" });
      } else if (hasFrom && hasTo && from[key] !== to[key]) {
        changed.push({ key, from: from[key] ?? "", to: to[key] ?? "" });
      }
    }
    if (added.length > 0 || removed.length > 0 || changed.length > 0) {
      changes.push({ path, added, removed, changed });
    }
  }
  return changes;
}

function diffReferencedTypes(fromSyntax: PacketSyntaxResult, toSyntax: PacketSyntaxResult) {
  const fromTypes = fromSyntax.referencedTypes;
  const toTypes = toSyntax.referencedTypes;
  const added: PacketReferencedTypeEntry[] = [];
  const removed: PacketReferencedTypeEntry[] = [];
  const changed: PacketReferencedTypeChange[] = [];
  const names = new Set([...Object.keys(fromTypes), ...Object.keys(toTypes)]);
  for (const name of [...names].sort()) {
    const fromSchema = fromTypes[name];
    const toSchema = toTypes[name];
    if (!fromSchema && toSchema) {
      added.push({ name, type: describePacketSchema(toSchema), schema: toSchema });
    } else if (fromSchema && !toSchema) {
      removed.push({ name, type: describePacketSchema(fromSchema), schema: fromSchema });
    } else if (fromSchema && toSchema && !isDeepStrictEqual(fromSchema, toSchema)) {
      changed.push({
        name,
        fromType: describePacketSchema(fromSchema),
        toType: describePacketSchema(toSchema),
        fromSchema,
        toSchema,
      });
    }
  }
  return { added, removed, changed };
}

function sideFromSyntax(version: string, syntax: PacketSyntaxResult): PacketCompareSide {
  return {
    version,
    found: true,
    name: syntax.name,
    packetId: syntax.packetId,
    fieldCount: syntax.fields.length,
  };
}

function sideFromError(version: string, error: PacketSyntaxError): PacketCompareSide {
  return {
    version,
    found: false,
    name: null,
    packetId: null,
    fieldCount: 0,
    error,
  };
}

function summarizeFieldList(entries: readonly PacketFieldEntry[], limit = 8): string {
  const shown = entries.slice(0, limit).map((entry) => `${entry.name} (${entry.type})`);
  if (entries.length > limit) shown.push(`... (${entries.length} total)`);
  return shown.join(", ");
}

function buildSummary(result: Omit<PacketCompareResult, "summary" | "notes">): string[] {
  const summary: string[] = [];
  if (result.status === "added") {
    summary.push(
      `Packet "${result.name}" exists in ${result.to.version} but not ${result.from.version}.`,
    );
    if (result.fields.added.length > 0) {
      summary.push(`Fields: ${summarizeFieldList(result.fields.added)}.`);
    }
    return summary;
  }
  if (result.status === "removed") {
    summary.push(
      `Packet "${result.name}" exists in ${result.from.version} but not ${result.to.version}.`,
    );
    if (result.fields.removed.length > 0) {
      summary.push(`Removed fields: ${summarizeFieldList(result.fields.removed)}.`);
    }
    return summary;
  }
  if (result.packetId.changed) {
    summary.push(`Packet id changed from ${result.packetId.from} to ${result.packetId.to}.`);
  }
  if (result.fields.added.length > 0) {
    summary.push(`Added fields: ${summarizeFieldList(result.fields.added)}.`);
  }
  if (result.fields.removed.length > 0) {
    summary.push(`Removed fields: ${summarizeFieldList(result.fields.removed)}.`);
  }
  if (result.fields.renamed.length > 0) {
    summary.push(
      `Renamed fields: ${result.fields.renamed
        .map((rename) => `${rename.from} -> ${rename.to}`)
        .join(", ")}.`,
    );
  }
  if (result.fields.changed.length > 0) {
    summary.push(
      `Changed fields: ${result.fields.changed
        .map((change) => `${change.name} (${change.changes.join(", ")})`)
        .join("; ")}.`,
    );
  }
  if (result.fields.orderChanged) summary.push("Field order changed.");
  if (result.mappingChanges.length > 0) {
    summary.push(
      `Enum/mapping changes: ${result.mappingChanges.map((change) => change.path).join(", ")}.`,
    );
  }
  if (
    result.referencedTypes.added.length > 0 ||
    result.referencedTypes.removed.length > 0 ||
    result.referencedTypes.changed.length > 0
  ) {
    summary.push(
      `Referenced types: ${result.referencedTypes.added.length} added, ${result.referencedTypes.removed.length} removed, ${result.referencedTypes.changed.length} changed.`,
    );
  }
  if (summary.length === 0) summary.push("No packet-id or schema differences.");
  return summary;
}

const COMPARE_NOTES = [
  "Field rename detection pairs a removed and added field with identical schemas at the same index, or a unique identical-schema match elsewhere in the packet.",
  "mappingChanges lists enum/numeric mapper entries added, removed, or renamed in packet fields and referenced types; nested paths use .field, [], ?, and {case}.",
];

export function comparePacketSyntax(input: PacketCompareInput): PacketCompareLookup {
  const fromLookup = getPacketSyntax({
    version: input.fromVersion,
    state: input.state,
    direction: input.direction,
    name: input.name,
  });
  if (!fromLookup.ok && fromLookup.error.code === "invalid_version") {
    return { ok: false, error: fromLookup.error };
  }
  const toLookup = getPacketSyntax({
    version: input.toVersion,
    state: input.state,
    direction: input.direction,
    name: input.name,
  });
  if (!toLookup.ok && toLookup.error.code === "invalid_version") {
    return { ok: false, error: toLookup.error };
  }
  if (!fromLookup.ok && !toLookup.ok) {
    const fromError = fromLookup.error;
    const toError = toLookup.error;
    if (fromError.code !== "unknown_packet" || toError.code !== "unknown_packet") {
      return { ok: false, error: fromError };
    }
    const suggestions = [
      ...new Set([...(fromError.suggestions ?? []), ...(toError.suggestions ?? [])]),
    ].slice(0, 8);
    return {
      ok: false,
      error: {
        ...fromError,
        message: `Packet "${input.name}" is not defined for ${input.direction} ${input.state} in Minecraft ${input.fromVersion} or ${input.toVersion}.`,
        ...(suggestions.length > 0 ? { suggestions } : {}),
      },
    };
  }
  if (!fromLookup.ok && fromLookup.error.code !== "unknown_packet") {
    return { ok: false, error: fromLookup.error };
  }
  if (!toLookup.ok && toLookup.error.code !== "unknown_packet") {
    return { ok: false, error: toLookup.error };
  }

  const fromSyntax = fromLookup.ok ? fromLookup.syntax : null;
  const toSyntax = toLookup.ok ? toLookup.syntax : null;
  const fromSide = fromSyntax
    ? sideFromSyntax(input.fromVersion, fromSyntax)
    : sideFromError(
        input.fromVersion,
        (fromLookup as { ok: false; error: PacketSyntaxError }).error,
      );
  const toSide = toSyntax
    ? sideFromSyntax(input.toVersion, toSyntax)
    : sideFromError(input.toVersion, (toLookup as { ok: false; error: PacketSyntaxError }).error);

  const fields: FieldDiff =
    fromSyntax && toSyntax
      ? diffPacketFields(fromSyntax.fields, toSyntax.fields)
      : {
          added: toSyntax ? fieldEntries(toSyntax.fields) : [],
          removed: fromSyntax ? fieldEntries(fromSyntax.fields) : [],
          renamed: [],
          changed: [],
          orderChanged: false,
          fromOrder: fromSyntax ? fieldEntries(fromSyntax.fields).map((entry) => entry.name) : [],
          toOrder: toSyntax ? fieldEntries(toSyntax.fields).map((entry) => entry.name) : [],
        };

  const fromMappers = fromSyntax
    ? collectSyntaxMappers(fromSyntax)
    : new Map<string, Record<string, string>>();
  const toMappers = toSyntax
    ? collectSyntaxMappers(toSyntax)
    : new Map<string, Record<string, string>>();
  let comparableFromMappers = fromMappers;
  if (fromSyntax && toSyntax && fields.renamed.length > 0) {
    comparableFromMappers = new Map<string, Record<string, string>>();
    for (const [path, mappings] of fromMappers) {
      comparableFromMappers.set(remapRenamedPath(path, fields.renamed), mappings);
    }
  }
  const mappingChanges = diffMappers(comparableFromMappers, toMappers);

  const referencedTypes =
    fromSyntax && toSyntax
      ? diffReferencedTypes(fromSyntax, toSyntax)
      : {
          added:
            toSyntax && !fromSyntax
              ? Object.entries(toSyntax.referencedTypes)
                  .sort(([left], [right]) => left.localeCompare(right))
                  .map(([name, schema]) => ({
                    name,
                    type: describePacketSchema(schema),
                    schema,
                  }))
              : [],
          removed:
            fromSyntax && !toSyntax
              ? Object.entries(fromSyntax.referencedTypes)
                  .sort(([left], [right]) => left.localeCompare(right))
                  .map(([name, schema]) => ({
                    name,
                    type: describePacketSchema(schema),
                    schema,
                  }))
              : [],
          changed: [],
        };

  const status = !fromSyntax
    ? "added"
    : !toSyntax
      ? "removed"
      : fields.added.length > 0 ||
          fields.removed.length > 0 ||
          fields.renamed.length > 0 ||
          fields.changed.length > 0 ||
          fields.orderChanged ||
          mappingChanges.length > 0 ||
          referencedTypes.added.length > 0 ||
          referencedTypes.removed.length > 0 ||
          referencedTypes.changed.length > 0 ||
          fromSyntax.packetId !== toSyntax.packetId
        ? "changed"
        : "unchanged";

  const base: Omit<PacketCompareResult, "summary" | "notes"> = {
    name: fromSyntax?.name ?? toSyntax?.name ?? input.name,
    state: input.state,
    direction: input.direction,
    from: fromSide,
    to: toSide,
    status,
    same: status === "unchanged",
    packetId: {
      from: fromSide.packetId,
      to: toSide.packetId,
      changed: fromSide.packetId !== toSide.packetId,
    },
    fields,
    mappingChanges,
    referencedTypes,
    example: {
      from: fromSyntax?.example ?? null,
      to: toSyntax?.example ?? null,
    },
  };
  return {
    ok: true,
    comparison: {
      ...base,
      summary: buildSummary(base),
      notes: COMPARE_NOTES,
    },
  };
}
