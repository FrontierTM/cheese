import type { PacketDirection, ProtocolState } from "@shared/contracts/models";
import { isSupportedVersion, loadVersionData } from "./catalog";
import { serializePacket } from "./packetSerialize";
import { readPacketMappings } from "./packetTypes";

export interface PacketSchemaField {
  name: string | null;
  anon: boolean;
  presence: "required" | "optional" | "conditional";
  type: string;
  schema: PacketSchemaNode;
}

export type PacketSchemaNode =
  | { kind: "primitive"; name: string }
  | { kind: "named"; name: string }
  | { kind: "container"; fields: PacketSchemaField[] }
  | {
      kind: "array";
      of: PacketSchemaNode;
      count?: number | string;
      countType?: string;
    }
  | {
      kind: "switch";
      compareTo: string;
      cases: Record<string, PacketSchemaNode>;
      default?: PacketSchemaNode;
    }
  | { kind: "option"; of: PacketSchemaNode }
  | { kind: "mapper"; type: PacketSchemaNode; mappings: Record<string, string> }
  | {
      kind: "bitfield";
      fields: Array<{ name: string; size: number; signed?: boolean }>;
    }
  | { kind: "buffer"; count?: number | string; countType?: string; rest?: boolean }
  | { kind: "void" }
  | { kind: "raw"; raw: unknown };

export interface PacketSyntaxResult {
  version: string;
  state: ProtocolState;
  direction: PacketDirection;
  wireDirection: "toServer" | "toClient";
  name: string;
  packetId: number;
  sendable: boolean;
  fields: PacketSchemaField[];
  referencedTypes: Record<string, PacketSchemaNode>;
  example: Record<string, unknown>;
  notes: string[];
}

export interface PacketSyntaxError {
  code: "invalid_version" | "unknown_packet" | "packet_definition_missing";
  message: string;
  hint?: string;
  suggestions?: string[];
}

export type PacketSyntaxLookup =
  { ok: true; syntax: PacketSyntaxResult } | { ok: false; error: PacketSyntaxError };

export interface PacketValidationResult {
  ok: boolean;
  version: string;
  state: ProtocolState;
  direction: PacketDirection;
  name: string;
  packetId: number | null;
  /** True when the packet can be sent by send_packet / send_packet_sequence. */
  sendable: boolean;
  data: Record<string, unknown>;
  errors: string[];
  warnings: string[];
  suggestions?: string[];
}

interface SyntaxContext {
  version: string;
  state: ProtocolState;
  direction: PacketDirection;
  wireDirection: "toServer" | "toClient";
  types: Record<string, unknown>;
  rootTypes: Record<string, unknown>;
  mappings: Map<string, number>;
  namedSchemaCache: Map<string, PacketSchemaNode | null>;
}

const OMIT = Symbol("omit");
type Normalized = unknown | typeof OMIT;

const PRIMITIVE_TYPES = new Set([
  "bool",
  "boolean",
  "varint",
  "varlong",
  "i8",
  "u8",
  "i16",
  "u16",
  "i32",
  "u32",
  "i64",
  "u64",
  "f32",
  "f64",
  "string",
  "pstring",
  "cstring",
  "UUID",
  "uuid",
  "native",
]);

const INTEGER_RANGES: Record<string, [bigint, bigint]> = {
  i8: [-128n, 127n],
  u8: [0n, 255n],
  i16: [-32_768n, 32_767n],
  u16: [0n, 65_535n],
  i32: [-2_147_483_648n, 2_147_483_647n],
  u32: [0n, 4_294_967_295n],
  varint: [-2_147_483_648n, 4_294_967_295n],
  i64: [-9_223_372_036_854_775_808n, 9_223_372_036_854_775_807n],
  u64: [0n, 18_446_744_073_709_551_615n],
  varlong: [-9_223_372_036_854_775_808n, 9_223_372_036_854_775_807n],
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isBigIntType(name: string): boolean {
  return name === "i64" || name === "u64" || name === "varlong";
}

function isIntegerType(name: string): boolean {
  return name in INTEGER_RANGES;
}

function isFloatType(name: string): boolean {
  return name === "f32" || name === "f64";
}

function primitiveKind(
  name: string,
): "bool" | "string" | "uuid" | "integer" | "float" | "native" | null {
  if (name === "bool" || name === "boolean") return "bool";
  if (name === "string" || name === "pstring" || name === "cstring") return "string";
  if (name === "UUID" || name === "uuid") return "uuid";
  if (isIntegerType(name)) return "integer";
  if (isFloatType(name)) return "float";
  if (name === "native") return "native";
  return null;
}

function wireDirection(direction: PacketDirection): "toServer" | "toClient" {
  return direction === "incoming" ? "toClient" : "toServer";
}

function createContext(
  version: string,
  state: ProtocolState,
  direction: PacketDirection,
): SyntaxContext | null {
  if (!isSupportedVersion(version)) return null;
  const data = loadVersionData(version);
  const protocolData = data.protocol as unknown as Record<string, any>;
  const wire = wireDirection(direction);
  const stateData = protocolData[state] as Record<string, any> | undefined;
  const directionTypes = stateData?.[wire]?.types as Record<string, unknown> | undefined;
  const rootTypes = (protocolData.types ?? {}) as Record<string, unknown>;
  const mappings = new Map<string, number>();
  for (const entry of readPacketMappings(version, state, direction)) {
    mappings.set(entry.name, entry.packetId);
  }
  return {
    version,
    state,
    direction,
    wireDirection: wire,
    types: directionTypes ?? {},
    rootTypes,
    mappings,
    namedSchemaCache: new Map(),
  };
}

function lookupRawType(ctx: SyntaxContext, name: string): unknown {
  if (Object.hasOwn(ctx.types, name)) return ctx.types[name];
  if (Object.hasOwn(ctx.rootTypes, name)) return ctx.rootTypes[name];
  return undefined;
}

function resolvePacketName(ctx: SyntaxContext, requested: string): string | null {
  const trimmed = requested.trim();
  if (!trimmed) return null;
  const candidates = [trimmed];
  if (trimmed.toLowerCase().startsWith("packet_")) candidates.push(trimmed.slice(7));
  for (const candidate of candidates) {
    if (ctx.mappings.has(candidate)) return candidate;
    const lower = candidate.toLowerCase();
    for (const name of ctx.mappings.keys()) {
      if (name.toLowerCase() === lower) return name;
    }
  }
  return null;
}

function editDistance(left: string, right: string): number {
  const rows = left.length + 1;
  const columns = right.length + 1;
  let previous = Array.from({ length: columns }, (_, index) => index);
  for (let row = 1; row < rows; row += 1) {
    const current = [row];
    for (let column = 1; column < columns; column += 1) {
      const substitution = left[row - 1] === right[column - 1] ? 0 : 1;
      current.push(
        Math.min(
          (previous[column] ?? 0) + 1,
          (current[column - 1] ?? 0) + 1,
          (previous[column - 1] ?? 0) + substitution,
        ),
      );
    }
    previous = current;
  }
  return previous[columns - 1] ?? 0;
}

function packetSuggestions(ctx: SyntaxContext, requested: string): string[] {
  const needle = requested
    .trim()
    .toLowerCase()
    .replace(/^packet_/, "");
  if (!needle) return [...ctx.mappings.keys()].slice(0, 8);
  return [...ctx.mappings.keys()]
    .map((name) => {
      const lower = name.toLowerCase();
      const contains = lower.includes(needle) || needle.includes(lower);
      const distance = editDistance(lower, needle);
      return { name, contains, distance };
    })
    .filter(
      (entry) => entry.contains || entry.distance <= Math.max(2, Math.floor(needle.length / 3)),
    )
    .sort(
      (left, right) =>
        Number(right.contains) - Number(left.contains) ||
        left.distance - right.distance ||
        left.name.length - right.name.length ||
        left.name.localeCompare(right.name),
    )
    .slice(0, 8)
    .map((entry) => entry.name);
}

function normalizeFields(
  rawFields: unknown,
  ctx: SyntaxContext,
  referenced: Set<string>,
): PacketSchemaField[] {
  if (!Array.isArray(rawFields)) return [];
  const fields: PacketSchemaField[] = [];
  for (const rawField of rawFields) {
    let name: string | null = null;
    let anon = false;
    let rawType: unknown;
    if (Array.isArray(rawField) && typeof rawField[0] === "string") {
      name = rawField[0];
      rawType = rawField[1];
    } else if (isRecord(rawField)) {
      if (typeof rawField.name === "string") name = rawField.name;
      anon = rawField.anon === true || name === null;
      rawType = rawField.type ?? rawField[1];
    } else {
      continue;
    }
    const builtSchema = buildTypeSchema(rawType, ctx, referenced);
    // Optional NBT uses TAG_End (0) rather than a presence boolean; expose it
    // as an optional field so validation accepts an omitted or null payload.
    // Length-prefixed optional NBT uses the same logical optionality.
    const schema: PacketSchemaNode =
      rawType === "anonOptionalNbt" ||
      rawType === "optionalNbt" ||
      rawType === "anonLengthPrefixedNbt"
        ? { kind: "option", of: builtSchema }
        : builtSchema;
    const presence: PacketSchemaField["presence"] =
      schema.kind === "option" ? "optional" : schema.kind === "switch" ? "conditional" : "required";
    fields.push({
      name,
      anon,
      presence,
      type: describeSchema(schema),
      schema,
    });
  }
  return fields;
}

function buildTypeSchema(
  raw: unknown,
  ctx: SyntaxContext,
  referenced: Set<string>,
): PacketSchemaNode {
  if (typeof raw === "string") {
    if (raw === "void") return { kind: "void" };
    if (PRIMITIVE_TYPES.has(raw)) return { kind: "primitive", name: raw };
    const definition = lookupRawType(ctx, raw);
    if (definition !== undefined) {
      referenced.add(raw);
      return { kind: "named", name: raw };
    }
    return { kind: "named", name: raw };
  }
  if (!Array.isArray(raw) || typeof raw[0] !== "string") {
    return { kind: "raw", raw };
  }
  const kind = raw[0];
  const args = raw[1];
  switch (kind) {
    case "container":
      return { kind: "container", fields: normalizeFields(args, ctx, referenced) };
    case "array": {
      const options = isRecord(args) ? args : {};
      const node: PacketSchemaNode = {
        kind: "array",
        of: buildTypeSchema(options.type, ctx, referenced),
      };
      if (typeof options.count === "number" || typeof options.count === "string") {
        node.count = options.count;
      }
      if (typeof options.countType === "string") node.countType = options.countType;
      return node;
    }
    case "switch": {
      const options = isRecord(args) ? args : {};
      const cases: Record<string, PacketSchemaNode> = {};
      const rawCases = isRecord(options.fields) ? options.fields : {};
      for (const [key, value] of Object.entries(rawCases)) {
        cases[key] = buildTypeSchema(value, ctx, referenced);
      }
      const node: PacketSchemaNode = {
        kind: "switch",
        compareTo: typeof options.compareTo === "string" ? options.compareTo : "",
        cases,
      };
      if (options.default !== undefined) {
        node.default = buildTypeSchema(options.default, ctx, referenced);
      }
      return node;
    }
    case "option":
      return { kind: "option", of: buildTypeSchema(args, ctx, referenced) };
    case "mapper": {
      const options = isRecord(args) ? args : {};
      const mappings: Record<string, string> = {};
      const rawMappings = isRecord(options.mappings) ? options.mappings : {};
      for (const [key, value] of Object.entries(rawMappings)) {
        mappings[key] = typeof value === "string" ? value : String(value);
      }
      return {
        kind: "mapper",
        type: buildTypeSchema(options.type, ctx, referenced),
        mappings,
      };
    }
    case "bitfield": {
      const fields: Array<{ name: string; size: number; signed?: boolean }> = [];
      if (Array.isArray(args)) {
        for (const entry of args) {
          if (!isRecord(entry) || typeof entry.name !== "string") continue;
          const size = typeof entry.size === "number" ? entry.size : 0;
          fields.push({
            name: entry.name,
            size,
            ...(typeof entry.signed === "boolean" ? { signed: entry.signed } : {}),
          });
        }
      }
      return { kind: "bitfield", fields };
    }
    case "buffer": {
      const options = isRecord(args) ? args : {};
      const node: PacketSchemaNode = { kind: "buffer" };
      if (typeof options.count === "number" || typeof options.count === "string") {
        node.count = options.count;
      }
      if (typeof options.countType === "string") node.countType = options.countType;
      if (options.rest === true || options.count === undefined) node.rest = options.rest === true;
      return node;
    }
    case "pstring":
    case "cstring":
      return { kind: "primitive", name: "string" };
    default:
      return { kind: "raw", raw };
  }
}

function namedSchema(ctx: SyntaxContext, name: string): PacketSchemaNode | null {
  if (ctx.namedSchemaCache.has(name)) return ctx.namedSchemaCache.get(name) ?? null;
  const raw = lookupRawType(ctx, name);
  if (raw === undefined) {
    ctx.namedSchemaCache.set(name, null);
    return null;
  }
  const schema = buildTypeSchema(raw, ctx, new Set());
  ctx.namedSchemaCache.set(name, schema);
  return schema;
}

function describeMapper(mappings: Record<string, string>): string {
  const entries = Object.entries(mappings);
  if (entries.length === 0) return "";
  const shown = entries.slice(0, 8).map(([key, value]) => `${key}=${value}`);
  const suffix = entries.length > shown.length ? `, ... (${entries.length} total)` : "";
  return ` { ${shown.join(", ")}${suffix} }`;
}

export function describePacketSchema(schema: PacketSchemaNode): string {
  return describeSchema(schema, 0);
}

function describeSchema(schema: PacketSchemaNode, depth = 0): string {
  switch (schema.kind) {
    case "primitive":
      return schema.name === "pstring" || schema.name === "cstring" ? "string" : schema.name;
    case "named":
      return schema.name;
    case "container":
      if (depth >= 4) return "{ ... }";
      return `{ ${schema.fields
        .map((field) =>
          field.anon
            ? describeSchema(field.schema, depth + 1)
            : `${field.name}${field.presence === "optional" ? "?" : ""}: ${describeSchema(field.schema, depth + 1)}`,
        )
        .join(", ")} }`;
    case "array": {
      const count =
        typeof schema.count === "number"
          ? String(schema.count)
          : typeof schema.count === "string"
            ? schema.count
            : "";
      return `${describeSchema(schema.of, depth + 1)}[${count}]`;
    }
    case "switch": {
      if (depth >= 3) return `switch(${schema.compareTo})`;
      const parts = Object.entries(schema.cases).map(
        ([key, value]) => `${key}: ${describeSchema(value, depth + 1)}`,
      );
      if (schema.default) parts.push(`default: ${describeSchema(schema.default, depth + 1)}`);
      return `switch(${schema.compareTo}) { ${parts.join("; ")} }`;
    }
    case "option":
      return `${describeSchema(schema.of, depth + 1)}?`;
    case "mapper":
      return `${describeSchema(schema.type, depth + 1)} mapper${describeMapper(schema.mappings)}`;
    case "bitfield":
      return `{ ${schema.fields.map((field) => `${field.name}: bit(${field.size})`).join(", ")} }`;
    case "buffer":
      if (typeof schema.count === "number") return `bytes[${schema.count}]`;
      if (typeof schema.count === "string") return `bytes[${schema.count}]`;
      return "bytes";
    case "void":
      return "void";
    case "raw":
      try {
        const text = JSON.stringify(schema.raw);
        return text.length > 100 ? `${text.slice(0, 97)}...` : text;
      } catch {
        return "unknown";
      }
  }
}

function collectReferencedTypes(
  names: Set<string>,
  ctx: SyntaxContext,
): Record<string, PacketSchemaNode> {
  const result: Record<string, PacketSchemaNode> = {};
  const pending = [...names];
  const visited = new Set<string>();
  while (pending.length > 0) {
    const name = pending.shift()!;
    if (visited.has(name)) continue;
    visited.add(name);
    const raw = lookupRawType(ctx, name);
    if (raw === undefined) continue;
    const schema = buildTypeSchema(raw, ctx, new Set());
    result[name] = schema;
    const nested = new Set<string>();
    collectNamedReferences(schema, nested);
    for (const child of nested) {
      if (!visited.has(child)) pending.push(child);
    }
  }
  return result;
}

function collectNamedReferences(schema: PacketSchemaNode, into: Set<string>): void {
  switch (schema.kind) {
    case "named":
      into.add(schema.name);
      break;
    case "container":
      for (const field of schema.fields) collectNamedReferences(field.schema, into);
      break;
    case "array":
    case "option":
      collectNamedReferences(schema.of, into);
      break;
    case "switch":
      for (const value of Object.values(schema.cases)) collectNamedReferences(value, into);
      if (schema.default) collectNamedReferences(schema.default, into);
      break;
    case "mapper":
      collectNamedReferences(schema.type, into);
      break;
    default:
      break;
  }
}

function resolveCase(
  schema: Extract<PacketSchemaNode, { kind: "switch" }>,
  value: unknown,
): PacketSchemaNode | undefined {
  if (value === undefined) return undefined;
  const key = String(value);
  if (Object.hasOwn(schema.cases, key)) return schema.cases[key];
  return schema.default;
}

function switchKeyFor(
  schema: Extract<PacketSchemaNode, { kind: "switch" }>,
  source: Record<string, unknown>,
  output: Record<string, unknown>,
): unknown {
  const path = schema.compareTo.replace(/^\//, "").split(/[./]/).filter(Boolean);
  const lookup = (root: Record<string, unknown>): unknown => {
    let current: unknown = root;
    for (const part of path) {
      if (!isRecord(current)) return undefined;
      current = current[part];
    }
    return current;
  };
  const normalized = lookup(output);
  return normalized !== undefined ? normalized : lookup(source);
}

function generateExampleObject(
  fields: PacketSchemaField[],
  ctx: SyntaxContext,
  depth: number,
  seen: Set<string>,
): Record<string, unknown> {
  const output: Record<string, unknown> = {};
  for (const field of fields) {
    if (field.anon) {
      applyInlineExample(field.schema, output, ctx, depth, seen);
      continue;
    }
    if (!field.name) continue;
    let schema = field.schema;
    if (schema.kind === "switch") {
      const selected = resolveCase(schema, switchKeyFor(schema, output, output));
      if (!selected || selected.kind === "void") continue;
      schema = selected;
    }
    if (schema.kind === "option") {
      output[field.name] = null;
      continue;
    }
    const value = exampleForSchema(schema, ctx, depth, seen);
    if (value !== OMIT) output[field.name] = value;
  }
  return output;
}

function applyInlineExample(
  schema: PacketSchemaNode,
  output: Record<string, unknown>,
  ctx: SyntaxContext,
  depth: number,
  seen: Set<string>,
): void {
  if (depth > 12) return;
  switch (schema.kind) {
    case "container":
      for (const field of schema.fields) {
        if (field.anon) {
          applyInlineExample(field.schema, output, ctx, depth + 1, seen);
          continue;
        }
        if (!field.name) continue;
        let fieldSchema = field.schema;
        if (fieldSchema.kind === "switch") {
          const selected = resolveCase(fieldSchema, switchKeyFor(fieldSchema, output, output));
          if (!selected || selected.kind === "void") continue;
          fieldSchema = selected;
        }
        if (fieldSchema.kind === "option") {
          output[field.name] = null;
          continue;
        }
        const value = exampleForSchema(fieldSchema, ctx, depth + 1, seen);
        if (value !== OMIT) output[field.name] = value;
      }
      break;
    case "switch": {
      const selected = resolveCase(schema, switchKeyFor(schema, output, output));
      if (selected) applyInlineExample(selected, output, ctx, depth + 1, seen);
      break;
    }
    case "named": {
      const resolved = namedSchema(ctx, schema.name);
      if (resolved && !seen.has(schema.name)) {
        seen.add(schema.name);
        try {
          applyInlineExample(resolved, output, ctx, depth + 1, seen);
        } finally {
          seen.delete(schema.name);
        }
      }
      break;
    }
    default:
      break;
  }
}

function exampleForSchema(
  schema: PacketSchemaNode,
  ctx: SyntaxContext,
  depth: number,
  seen: Set<string>,
): unknown | typeof OMIT {
  if (depth > 12) return null;
  switch (schema.kind) {
    case "primitive": {
      const kind = primitiveKind(schema.name);
      if (kind === "bool") return false;
      if (kind === "string") return "";
      if (kind === "uuid") return "00000000-0000-0000-0000-000000000000";
      if (kind === "integer" || kind === "float") return 0;
      return null;
    }
    case "named": {
      if (seen.has(schema.name)) return null;
      const resolved = namedSchema(ctx, schema.name);
      if (!resolved) return null;
      seen.add(schema.name);
      try {
        return exampleForSchema(resolved, ctx, depth + 1, seen);
      } finally {
        seen.delete(schema.name);
      }
    }
    case "container":
      return generateExampleObject(schema.fields, ctx, depth + 1, seen);
    case "array": {
      if (typeof schema.count === "number" && schema.count >= 0 && schema.count <= 4) {
        return Array.from({ length: schema.count }, () =>
          exampleForSchema(schema.of, ctx, depth + 1, seen),
        );
      }
      return [];
    }
    case "switch": {
      const fallback =
        schema.default ??
        Object.values(schema.cases).find((entry) => entry.kind !== "void") ??
        Object.values(schema.cases)[0];
      if (!fallback || fallback.kind === "void") return OMIT;
      return exampleForSchema(fallback, ctx, depth + 1, seen);
    }
    case "option":
      return null;
    case "mapper": {
      const first = Object.entries(schema.mappings)[0];
      if (!first) return 0;
      return /^-?\d+$/.test(first[0]) ? Number(first[0]) : first[1];
    }
    case "bitfield": {
      const result: Record<string, number> = {};
      for (const field of schema.fields) result[field.name] = 0;
      return result;
    }
    case "buffer":
      if (typeof schema.count === "number" && schema.count >= 0 && schema.count <= 32) {
        return `0x${"00".repeat(schema.count)}`;
      }
      return "0x";
    case "void":
      return OMIT;
    case "raw":
      return null;
  }
}

function fieldNamesFromSchema(schema: PacketSchemaNode, into: Set<string>): void {
  if (schema.kind === "container") {
    for (const field of schema.fields) {
      if (field.name) into.add(field.name);
      if (field.anon) fieldNamesFromSchema(field.schema, into);
    }
    return;
  }
  if (schema.kind === "switch") {
    for (const value of Object.values(schema.cases)) fieldNamesFromSchema(value, into);
    if (schema.default) fieldNamesFromSchema(schema.default, into);
  }
}

function possibleFieldNames(fields: PacketSchemaField[]): Set<string> {
  const names = new Set<string>();
  for (const field of fields) {
    if (field.name) names.add(field.name);
    if (field.anon) fieldNamesFromSchema(field.schema, names);
  }
  return names;
}

function fieldPath(prefix: string, name: string): string {
  if (!prefix) return name;
  return prefix === "[]" ? `[${name}]` : `${prefix}.${name}`;
}

function parseHexBytes(value: string): Buffer | null {
  const hex = value.replace(/\s+/g, "").replace(/^0x/i, "");
  if (hex.length % 2 !== 0 || !/^[0-9a-f]*$/i.test(hex)) return null;
  return Buffer.from(hex, "hex");
}

function normalizeBufferValue(value: unknown, path: string, errors: string[]): Buffer | null {
  if (value instanceof Uint8Array) return Buffer.from(value);
  if (Array.isArray(value)) {
    if (value.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255)) {
      return Buffer.from(value as number[]);
    }
    errors.push(`${path}: expected bytes (hex string, byte array, or $cheese bytes tag).`);
    return null;
  }
  if (isRecord(value) && value.$cheese === "bytes" && typeof value.v === "string") {
    const parsed = parseHexBytes(value.v);
    if (parsed) return parsed;
    errors.push(`${path}: invalid $cheese bytes tag; "v" must be an even-length hex string.`);
    return null;
  }
  if (typeof value === "string") {
    const parsed = parseHexBytes(value);
    if (parsed) return parsed;
    errors.push(`${path}: expected a hex byte string.`);
    return null;
  }
  errors.push(`${path}: expected bytes (hex string, byte array, or $cheese bytes tag).`);
  return null;
}

function normalizePrimitiveValue(
  name: string,
  value: unknown,
  path: string,
  errors: string[],
  warnings: string[],
): Normalized {
  const kind = primitiveKind(name);
  if (!kind || kind === "native") return value;
  if (kind === "bool") {
    if (typeof value === "boolean") return value;
    errors.push(`${path}: expected boolean for ${name}, got ${typeof value}.`);
    return value;
  }
  if (kind === "string") {
    if (typeof value === "string") return value;
    errors.push(`${path}: expected string for ${name}, got ${typeof value}.`);
    return value;
  }
  if (kind === "uuid") {
    if (
      typeof value === "string" &&
      (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value) ||
        /^[0-9a-f]{32}$/i.test(value))
    ) {
      return value;
    }
    errors.push(`${path}: expected UUID string for ${name}.`);
    return value;
  }
  if (kind === "float") {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    errors.push(`${path}: expected finite number for ${name}, got ${typeof value}.`);
    return value;
  }
  if (!isIntegerType(name)) return value;
  if (isBigIntType(name)) {
    let big: bigint | null = null;
    if (typeof value === "bigint") {
      big = value;
    } else if (typeof value === "number" && Number.isFinite(value) && Number.isInteger(value)) {
      if (!Number.isSafeInteger(value)) {
        warnings.push(
          `${path}: number exceeds JavaScript's safe integer range and may lose precision; pass a decimal string or $cheese bigint for ${name}.`,
        );
      }
      big = BigInt(value);
    } else if (typeof value === "string" && /^-?\d+$/.test(value.trim())) {
      big = BigInt(value.trim());
    } else if (
      isRecord(value) &&
      value.$cheese === "bigint" &&
      typeof value.v === "string" &&
      /^-?\d+$/.test(value.v.trim())
    ) {
      big = BigInt(value.v.trim());
    }
    if (big === null) {
      errors.push(`${path}: expected integer, decimal string, or $cheese bigint for ${name}.`);
      return value;
    }
    const range = INTEGER_RANGES[name];
    if (range && (big < range[0] || big > range[1])) {
      errors.push(`${path}: value ${big.toString()} is out of range for ${name}.`);
    }
    return big;
  }
  if (typeof value !== "number" || !Number.isFinite(value) || !Number.isInteger(value)) {
    errors.push(`${path}: expected integer number for ${name}.`);
    return value;
  }
  const range = INTEGER_RANGES[name];
  if (range && (BigInt(value) < range[0] || BigInt(value) > range[1])) {
    errors.push(`${path}: value ${value} is out of range for ${name}.`);
  }
  return value;
}

function normalizeValue(
  schema: PacketSchemaNode,
  value: unknown,
  path: string,
  ctx: SyntaxContext,
  errors: string[],
  warnings: string[],
  depth: number,
  source: Record<string, unknown>,
  output: Record<string, unknown>,
): Normalized {
  if (depth > 64) {
    errors.push(`${path}: packet data is nested too deeply.`);
    return value;
  }
  switch (schema.kind) {
    case "primitive":
      return normalizePrimitiveValue(schema.name, value, path, errors, warnings);
    case "named": {
      const resolved = namedSchema(ctx, schema.name);
      if (!resolved) {
        warnings.push(
          `${path}: no schema definition for type "${schema.name}"; value passed through without deep validation.`,
        );
        return value;
      }
      return normalizeValue(
        resolved,
        value,
        path,
        ctx,
        errors,
        warnings,
        depth + 1,
        source,
        output,
      );
    }
    case "container": {
      if (!isRecord(value)) {
        errors.push(`${path}: expected an object.`);
        return value;
      }
      return normalizeContainerFields(schema.fields, value, path, ctx, errors, warnings, depth + 1);
    }
    case "array": {
      if (!Array.isArray(value)) {
        errors.push(`${path}: expected an array.`);
        return value;
      }
      let expectedCount: number | null = null;
      if (typeof schema.count === "number") expectedCount = schema.count;
      else if (typeof schema.count === "string") {
        const countValue = output[schema.count] ?? source[schema.count];
        if (typeof countValue === "number" && Number.isFinite(countValue)) {
          expectedCount = countValue;
        }
      }
      if (expectedCount !== null && value.length !== expectedCount) {
        errors.push(
          `${path}: expected ${expectedCount} item(s) for this array, got ${value.length}.`,
        );
      }
      const result: unknown[] = [];
      value.forEach((entry, index) => {
        const normalized = normalizeValue(
          schema.of,
          entry,
          `${path}[${index}]`,
          ctx,
          errors,
          warnings,
          depth + 1,
          source,
          output,
        );
        result.push(normalized === OMIT ? null : normalized);
      });
      return result;
    }
    case "switch": {
      const selected = resolveCase(schema, switchKeyFor(schema, source, output));
      if (!selected) {
        warnings.push(
          `${path}: switch(${schema.compareTo}) could not be resolved (${String(switchKeyFor(schema, source, output))}); field ignored.`,
        );
        return OMIT;
      }
      if (selected.kind === "void") {
        if (value !== undefined) {
          warnings.push(
            `${path}: ignored because switch(${schema.compareTo}) selects void for the current field values.`,
          );
        }
        return OMIT;
      }
      return normalizeValue(
        selected,
        value,
        path,
        ctx,
        errors,
        warnings,
        depth + 1,
        source,
        output,
      );
    }
    case "option": {
      if (value === undefined || value === null) return OMIT;
      return normalizeValue(
        schema.of,
        value,
        path,
        ctx,
        errors,
        warnings,
        depth + 1,
        source,
        output,
      );
    }
    case "mapper": {
      const entries = Object.entries(schema.mappings);
      if (
        typeof value === "number" &&
        Number.isInteger(value) &&
        schema.mappings[String(value)] !== undefined
      ) {
        return value;
      }
      if (typeof value === "string") {
        if (entries.some(([, mapped]) => mapped === value)) return value;
        if (/^-?\d+$/.test(value) && schema.mappings[value] !== undefined) {
          warnings.push(`${path}: numeric mapper key "${value}" coerced to number.`);
          return Number(value);
        }
      }
      if (typeof value === "bigint") {
        const numeric = Number(value);
        if (Number.isInteger(numeric) && schema.mappings[String(numeric)] !== undefined) {
          return numeric;
        }
      }
      const allowed = entries.map(([key, mapped]) => `${key}=${mapped}`).join(", ");
      errors.push(
        `${path}: invalid mapper value ${JSON.stringify(value)}; expected one of ${allowed || "(none)"}.`,
      );
      return value;
    }
    case "bitfield": {
      if (!isRecord(value)) {
        errors.push(
          `${path}: expected an object with fields ${schema.fields.map((f) => f.name).join(", ")}.`,
        );
        return value;
      }
      const result: Record<string, number> = {};
      for (const field of schema.fields) {
        const raw = value[field.name];
        if (typeof raw !== "number" || !Number.isFinite(raw) || !Number.isInteger(raw)) {
          errors.push(`${path}.${field.name}: expected integer for bitfield (${field.size} bits).`);
          continue;
        }
        let min: bigint;
        let max: bigint;
        if (field.signed) {
          min = -(1n << BigInt(field.size - 1));
          max = (1n << BigInt(field.size - 1)) - 1n;
        } else {
          min = 0n;
          max = (1n << BigInt(field.size)) - 1n;
        }
        const numeric = BigInt(raw);
        if (numeric < min || numeric > max) {
          errors.push(
            `${path}.${field.name}: value ${raw} is out of range for ${field.signed ? "signed" : "unsigned"} ${field.size}-bit field.`,
          );
        }
        result[field.name] = raw;
      }
      for (const key of Object.keys(value)) {
        if (!schema.fields.some((field) => field.name === key)) {
          warnings.push(`${path}.${key}: unknown bitfield component; the encoder ignores it.`);
        }
      }
      return result;
    }
    case "buffer": {
      const buffer = normalizeBufferValue(value, path, errors);
      if (buffer && typeof schema.count === "number" && buffer.length !== schema.count) {
        errors.push(
          `${path}: expected ${schema.count} byte(s) for this buffer, got ${buffer.length}.`,
        );
      }
      return buffer ?? value;
    }
    case "void":
      if (value !== undefined) {
        warnings.push(`${path}: value ignored for void field.`);
      }
      return OMIT;
    case "raw":
      return value;
  }
}

function normalizeInlineType(
  schema: PacketSchemaNode,
  source: Record<string, unknown>,
  output: Record<string, unknown>,
  path: string,
  consumed: Set<string>,
  ctx: SyntaxContext,
  errors: string[],
  warnings: string[],
  depth: number,
): void {
  switch (schema.kind) {
    case "container":
      normalizeContainerFieldsInto(
        schema.fields,
        source,
        output,
        path,
        consumed,
        ctx,
        errors,
        warnings,
        depth + 1,
      );
      break;
    case "switch": {
      const selected = resolveCase(schema, switchKeyFor(schema, source, output));
      if (!selected || selected.kind === "void") break;
      normalizeInlineType(
        selected,
        source,
        output,
        path,
        consumed,
        ctx,
        errors,
        warnings,
        depth + 1,
      );
      break;
    }
    case "named": {
      const resolved = namedSchema(ctx, schema.name);
      if (resolved) {
        normalizeInlineType(
          resolved,
          source,
          output,
          path,
          consumed,
          ctx,
          errors,
          warnings,
          depth + 1,
        );
      }
      break;
    }
    case "option":
      normalizeInlineType(
        schema.of,
        source,
        output,
        path,
        consumed,
        ctx,
        errors,
        warnings,
        depth + 1,
      );
      break;
    default:
      break;
  }
}

function normalizeContainerFieldsInto(
  fields: PacketSchemaField[],
  source: Record<string, unknown>,
  output: Record<string, unknown>,
  prefix: string,
  consumed: Set<string>,
  ctx: SyntaxContext,
  errors: string[],
  warnings: string[],
  depth: number,
): void {
  if (depth > 64) {
    errors.push(`${prefix || "$"}: packet data is nested too deeply.`);
    return;
  }
  for (const field of fields) {
    if (field.anon || !field.name) {
      normalizeInlineType(
        field.schema,
        source,
        output,
        prefix,
        consumed,
        ctx,
        errors,
        warnings,
        depth + 1,
      );
      continue;
    }
    const name = field.name;
    const path = fieldPath(prefix, name);
    const raw = source[name];
    const schema = field.schema;
    if (schema.kind === "switch") {
      const selected = resolveCase(schema, switchKeyFor(schema, source, output));
      if (!selected) {
        continue;
      }
      if (selected.kind === "void") {
        if (raw !== undefined) {
          warnings.push(
            `${path}: ignored because switch(${schema.compareTo}) selects void for the current field values.`,
          );
        }
        continue;
      }
      if (raw === undefined) {
        if (selected.kind === "option") continue;
        errors.push(`Missing required field "${path}" (${describeSchema(selected)}).`);
        continue;
      }
      consumed.add(name);
      const normalized = normalizeValue(
        selected,
        raw,
        path,
        ctx,
        errors,
        warnings,
        depth + 1,
        source,
        output,
      );
      if (normalized !== OMIT) output[name] = normalized;
      continue;
    }
    if (schema.kind === "option") {
      if (raw === undefined || raw === null) continue;
      consumed.add(name);
      const normalized = normalizeValue(
        schema,
        raw,
        path,
        ctx,
        errors,
        warnings,
        depth + 1,
        source,
        output,
      );
      if (normalized !== OMIT) output[name] = normalized;
      continue;
    }
    if (raw === undefined) {
      errors.push(`Missing required field "${path}" (${describeSchema(schema)}).`);
      continue;
    }
    consumed.add(name);
    const normalized = normalizeValue(
      schema,
      raw,
      path,
      ctx,
      errors,
      warnings,
      depth + 1,
      source,
      output,
    );
    if (normalized !== OMIT) output[name] = normalized;
  }
}

function normalizeContainerFields(
  fields: PacketSchemaField[],
  source: Record<string, unknown>,
  prefix: string,
  ctx: SyntaxContext,
  errors: string[],
  warnings: string[],
  depth: number,
): Record<string, unknown> {
  const output: Record<string, unknown> = {};
  const consumed = new Set<string>();
  normalizeContainerFieldsInto(
    fields,
    source,
    output,
    prefix,
    consumed,
    ctx,
    errors,
    warnings,
    depth,
  );
  const possible = possibleFieldNames(fields);
  for (const key of Object.keys(source)) {
    if (consumed.has(key)) continue;
    const path = fieldPath(prefix, key);
    if (possible.has(key)) {
      warnings.push(
        `${path}: field is ignored because its condition is not active in this packet variant.`,
      );
    } else {
      warnings.push(
        `${path}: unknown field is not defined by this packet; the encoder ignores it.`,
      );
    }
  }
  return output;
}

function packetContainerSchema(rawDefinition: unknown, ctx: SyntaxContext): PacketSchemaNode {
  return buildTypeSchema(rawDefinition, ctx, new Set());
}

function resolvePacketDefinition(ctx: SyntaxContext, name: string): unknown {
  const direct = ctx.types[`packet_${name}`];
  if (direct !== undefined) return direct;
  const packetType = ctx.types.packet;
  if (Array.isArray(packetType) && packetType[0] === "container" && Array.isArray(packetType[1])) {
    for (const field of packetType[1]) {
      if (!isRecord(field) || field.name !== "params") continue;
      const fieldType = field.type;
      if (!Array.isArray(fieldType) || fieldType[0] !== "switch") continue;
      const options = isRecord(fieldType[1]) ? fieldType[1] : {};
      if (options.compareTo !== "name" || !isRecord(options.fields)) continue;
      const mapped = options.fields[name];
      if (typeof mapped === "string") {
        const resolved = lookupRawType(ctx, mapped);
        if (resolved !== undefined) return resolved;
      }
      if (mapped !== undefined) return mapped;
    }
  }
  return lookupRawType(ctx, `packet_common_${name}`);
}

function errorResult(
  input: { version: string; state: ProtocolState; direction: PacketDirection; name: string },
  error: PacketSyntaxError,
): PacketValidationResult {
  return {
    ok: false,
    version: input.version,
    state: input.state,
    direction: input.direction,
    name: input.name,
    packetId: null,
    sendable: input.state === "play" && input.direction === "outgoing",
    data: {},
    errors: [error.message],
    warnings: [],
    ...(error.suggestions ? { suggestions: error.suggestions } : {}),
  };
}

export interface PacketLookupInput {
  version: string;
  state: ProtocolState;
  direction: PacketDirection;
  name: string;
}

export function getPacketSyntax(input: PacketLookupInput): PacketSyntaxLookup {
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
  const ctx = createContext(input.version, input.state, input.direction);
  if (!ctx) {
    return {
      ok: false,
      error: {
        code: "invalid_version",
        message: `Unsupported Minecraft version "${input.version}".`,
        hint: "Call get_catalog for the supported version labels.",
      },
    };
  }
  const resolved = resolvePacketName(ctx, input.name);
  if (!resolved) {
    const suggestions = packetSuggestions(ctx, input.name);
    return {
      ok: false,
      error: {
        code: "unknown_packet",
        message: `Packet "${input.name}" is not defined for ${input.direction} ${input.state} in Minecraft ${input.version}.`,
        hint: "Call get_syntax_packet with a packet name from get_packet_types, or check state and direction.",
        ...(suggestions.length > 0 ? { suggestions } : {}),
      },
    };
  }
  const packetId = ctx.mappings.get(resolved) ?? null;
  if (packetId === null) {
    return {
      ok: false,
      error: {
        code: "unknown_packet",
        message: `Packet "${resolved}" has no protocol id for ${input.direction} ${input.state} in Minecraft ${input.version}.`,
      },
    };
  }
  const rawDefinition = resolvePacketDefinition(ctx, resolved);
  if (rawDefinition === undefined) {
    return {
      ok: false,
      error: {
        code: "packet_definition_missing",
        message: `Protocol data has no definition for packet "${resolved}" in ${input.direction} ${input.state} for Minecraft ${input.version}.`,
        hint: "Try a different version or inspect get_packet_types.",
      },
    };
  }
  const referencedNames = new Set<string>();
  const schema = packetContainerSchema(rawDefinition, ctx);
  const fields = schema.kind === "container" ? schema.fields : [];
  // Populate references discovered while building the top-level schema.
  if (schema.kind === "container") {
    for (const field of schema.fields) collectNamedReferences(field.schema, referencedNames);
  } else {
    collectNamedReferences(schema, referencedNames);
  }
  const referencedTypes = collectReferencedTypes(referencedNames, ctx);
  const example = generateExampleObject(fields, ctx, 0, new Set());
  const notes = [
    "Fields marked conditional depend on earlier switch fields; optional fields may be omitted or null.",
    "Example values are placeholders generated from the schema; adjust them for the action you intend.",
    "Binary fields accept a hex string such as 0x0a0b or a $cheese bytes tag; 64-bit integers accept decimal strings or $cheese bigint tags.",
  ];
  if (input.direction === "incoming") {
    notes.push(
      "Incoming packets are clientbound (server to client); send_packet only sends outgoing play packets.",
    );
  } else if (input.state !== "play") {
    notes.push("Only play-state outgoing packets can be sent by send_packet.");
  }
  return {
    ok: true,
    syntax: {
      version: input.version,
      state: input.state,
      direction: input.direction,
      wireDirection: ctx.wireDirection,
      name: resolved,
      packetId,
      sendable: input.state === "play" && input.direction === "outgoing",
      fields,
      referencedTypes,
      example,
      notes,
    },
  };
}

export interface PacketValidationInput extends PacketLookupInput {
  data: Record<string, unknown>;
}

export type PacketValidationEncodeResult =
  | {
      ok: true;
      version: string;
      state: ProtocolState;
      direction: PacketDirection;
      name: string;
      packetId: number;
      sendable: boolean;
      data: Record<string, unknown>;
      raw: Buffer;
      errors: [];
      warnings: string[];
      suggestions?: string[];
    }
  | {
      ok: false;
      version: string;
      state: ProtocolState;
      direction: PacketDirection;
      name: string;
      packetId: number | null;
      sendable: boolean;
      data: Record<string, unknown>;
      raw: null;
      errors: string[];
      warnings: string[];
      suggestions?: string[];
    };

interface PacketValidationWithRaw {
  result: PacketValidationResult;
  raw: Buffer | null;
}

/** Validate decoded packet data and encode the normalized result once for the wire. */
function validatePacketDataWithRaw(input: PacketValidationInput): PacketValidationWithRaw {
  if (!isSupportedVersion(input.version)) {
    return {
      result: errorResult(input, {
        code: "invalid_version",
        message: `Unsupported Minecraft version "${input.version}".`,
        hint: "Call get_catalog for the supported version labels.",
      }),
      raw: null,
    };
  }
  const ctx = createContext(input.version, input.state, input.direction);
  if (!ctx) {
    return {
      result: errorResult(input, {
        code: "invalid_version",
        message: `Unsupported Minecraft version "${input.version}".`,
        hint: "Call get_catalog for the supported version labels.",
      }),
      raw: null,
    };
  }
  const resolved = resolvePacketName(ctx, input.name);
  if (!resolved) {
    const suggestions = packetSuggestions(ctx, input.name);
    return {
      result: errorResult(input, {
        code: "unknown_packet",
        message: `Packet "${input.name}" is not defined for ${input.direction} ${input.state} in Minecraft ${input.version}.`,
        hint: "Call get_syntax_packet with a packet name from get_packet_types, or check state and direction.",
        ...(suggestions.length > 0 ? { suggestions } : {}),
      }),
      raw: null,
    };
  }
  const packetId = ctx.mappings.get(resolved) ?? null;
  if (packetId === null) {
    return {
      result: errorResult(input, {
        code: "unknown_packet",
        message: `Packet "${resolved}" has no protocol id for ${input.direction} ${input.state} in Minecraft ${input.version}.`,
      }),
      raw: null,
    };
  }
  const rawDefinition = resolvePacketDefinition(ctx, resolved);
  if (rawDefinition === undefined) {
    return {
      result: errorResult(input, {
        code: "packet_definition_missing",
        message: `Protocol data has no definition for packet "${resolved}" in ${input.direction} ${input.state} for Minecraft ${input.version}.`,
      }),
      raw: null,
    };
  }
  const schema = packetContainerSchema(rawDefinition, ctx);
  const errors: string[] = [];
  const warnings: string[] = [];
  const sendable = input.state === "play" && input.direction === "outgoing";
  if (!isRecord(input.data)) {
    errors.push("Packet data must be a JSON object.");
    return {
      result: {
        ok: false,
        version: input.version,
        state: input.state,
        direction: input.direction,
        name: resolved,
        packetId,
        sendable,
        data: {},
        errors,
        warnings,
      },
      raw: null,
    };
  }
  const normalized =
    schema.kind === "container"
      ? normalizeContainerFields(schema.fields, input.data, "", ctx, errors, warnings, 0)
      : input.data;
  let raw: Buffer | null = null;
  if (errors.length === 0) {
    try {
      raw = serializePacket({
        version: input.version,
        state: input.state,
        direction: input.direction,
        name: resolved,
        data: normalized,
      });
    } catch (error) {
      errors.push(
        `Encoder rejected ${resolved}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  return {
    result: {
      ok: errors.length === 0,
      version: input.version,
      state: input.state,
      direction: input.direction,
      name: resolved,
      packetId,
      sendable,
      data: normalized,
      errors,
      warnings,
    },
    raw: errors.length === 0 ? raw : null,
  };
}

/** Validate decoded packet data, then encode the normalized result for the wire. */
export function validateAndEncodePacket(
  input: PacketValidationInput,
): PacketValidationEncodeResult {
  const { result, raw } = validatePacketDataWithRaw(input);
  if (!result.ok || result.packetId === null || raw === null) {
    return { ...result, ok: false, packetId: result.packetId, raw: null };
  }
  return {
    ...result,
    ok: true,
    packetId: result.packetId,
    raw,
    errors: [],
  };
}

export function validatePacketData(input: PacketValidationInput): PacketValidationResult {
  return validatePacketDataWithRaw(input).result;
}
