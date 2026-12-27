import { hasControlCharacters, isRecord } from "@shared/validation/guards";
import {
  CODEC_COUNT_PREFIXES,
  CODEC_PRIMITIVE_TYPES,
  type CodecCount,
  type CodecCountPrefix,
  type CodecFieldSpec,
  type CodecPrimitiveType,
  MAX_CODEC_ARRAY_ITEMS,
  MAX_CODEC_BYTES,
  MAX_CODEC_CASES,
  MAX_CODEC_DEPTH,
  MAX_CODEC_FIELDS,
  MAX_CODEC_NAME_LENGTH,
} from "./codecTypes";

const RESERVED_CODEC_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function isCountPrefix(value: unknown): value is CodecCountPrefix {
  return typeof value === "string" && (CODEC_COUNT_PREFIXES as readonly string[]).includes(value);
}

export function isCodecPrimitiveType(value: unknown): value is CodecPrimitiveType {
  return typeof value === "string" && (CODEC_PRIMITIVE_TYPES as readonly string[]).includes(value);
}

export interface FieldBudget {
  count: number;
}

export interface FieldReadOptions {
  requireName: boolean;
  /** Sibling field names declared before this field, for `switch.on` checks. */
  priorNames?: ReadonlySet<string>;
}

function readCountSpec(
  raw: unknown,
  path: string,
  maxFixed: number,
): { ok: true; count: CodecCount } | { ok: false; error: string } {
  if (typeof raw === "number") {
    if (!Number.isInteger(raw) || raw < 0 || raw > maxFixed) {
      return { ok: false, error: `${path}.count must be an integer from 0 to ${maxFixed}.` };
    }
    return { ok: true, count: raw };
  }
  if (isCountPrefix(raw)) return { ok: true, count: raw };
  return {
    ok: false,
    error: `${path}.count must be a fixed number or one of ${CODEC_COUNT_PREFIXES.join(", ")}.`,
  };
}

export function readFieldSpec(
  value: unknown,
  path: string,
  depth: number,
  budget: FieldBudget,
  options: FieldReadOptions,
): { ok: true; field: CodecFieldSpec } | { ok: false; error: string } {
  if (!isRecord(value)) return { ok: false, error: `${path} must be an object.` };
  budget.count += 1;
  if (budget.count > MAX_CODEC_FIELDS) {
    return { ok: false, error: `A codec can contain at most ${MAX_CODEC_FIELDS} fields.` };
  }
  if (depth > MAX_CODEC_DEPTH) {
    return { ok: false, error: `Fields can be nested at most ${MAX_CODEC_DEPTH} levels deep.` };
  }

  let name: string | undefined;
  if (value.name !== undefined) {
    if (typeof value.name !== "string") {
      return { ok: false, error: `${path}.name must be text.` };
    }
    const trimmed = value.name.trim();
    if (!trimmed || trimmed.length > MAX_CODEC_NAME_LENGTH) {
      return {
        ok: false,
        error: `${path}.name must be 1–${MAX_CODEC_NAME_LENGTH} characters.`,
      };
    }
    if (hasControlCharacters(trimmed) || RESERVED_CODEC_KEYS.has(trimmed)) {
      return { ok: false, error: `${path}.name uses a reserved or invalid field name.` };
    }
    if (!options.requireName) {
      return { ok: false, error: `${path} is a value schema and cannot have a name.` };
    }
    name = trimmed;
  } else if (options.requireName) {
    return { ok: false, error: `${path}.name is required.` };
  }

  const type = value.type;
  if (typeof type !== "string") {
    return { ok: false, error: `${path}.type is required.` };
  }

  if (value.endian !== undefined && value.endian !== "be" && value.endian !== "le") {
    return { ok: false, error: `${path}.endian must be "be" or "le".` };
  }
  const endian = value.endian === "le" ? ("le" as const) : undefined;

  if (isCodecPrimitiveType(type)) {
    const field: CodecFieldSpec = { ...(name !== undefined ? { name } : {}), type };
    if (endian) field.endian = endian;
    if (type === "bytes") {
      if (value.count === undefined) {
        return { ok: false, error: `${path}.count is required for bytes fields.` };
      }
      const count = readCountSpec(value.count, path, MAX_CODEC_BYTES);
      if (!count.ok) return count;
      field.count = count.count;
    } else if (value.count !== undefined) {
      return { ok: false, error: `${path}.count is only valid for bytes fields.` };
    }
    return { ok: true, field };
  }

  if (type === "array") {
    if (value.count === undefined) {
      return { ok: false, error: `${path}.count is required for array fields.` };
    }
    const count = readCountSpec(value.count, path, MAX_CODEC_ARRAY_ITEMS);
    if (!count.ok) return count;
    if (value.of === undefined) {
      return { ok: false, error: `${path}.of is required for array fields.` };
    }
    const item = readFieldSpec(value.of, `${path}[]`, depth + 1, budget, {
      requireName: false,
    });
    if (!item.ok) return item;
    const field: CodecFieldSpec = {
      ...(name !== undefined ? { name } : {}),
      type,
      count: count.count,
    };
    if (endian) field.endian = endian;
    field.of = item.field;
    return { ok: true, field };
  }

  if (type === "optional") {
    if (value.of === undefined) {
      return { ok: false, error: `${path}.of is required for optional fields.` };
    }
    const inner = readFieldSpec(value.of, `${path}?`, depth + 1, budget, {
      requireName: false,
    });
    if (!inner.ok) return inner;
    const field: CodecFieldSpec = {
      ...(name !== undefined ? { name } : {}),
      type,
      of: inner.field,
    };
    if (endian) field.endian = endian;
    return { ok: true, field };
  }

  if (type === "struct") {
    if (!Array.isArray(value.fields) || value.fields.length === 0) {
      return { ok: false, error: `${path}.fields must contain at least one field.` };
    }
    const fields: CodecFieldSpec[] = [];
    const names = new Set<string>();
    const priorNames = new Set<string>();
    for (let index = 0; index < value.fields.length; index += 1) {
      const childPath = `${path}.${
        typeof value.fields[index] === "object" &&
        value.fields[index] !== null &&
        typeof (
          value.fields[index] as {
            name?: unknown;
          }
        ).name === "string"
          ? (
              value.fields[index] as {
                name: string;
              }
            ).name || `fields[${index}]`
          : `fields[${index}]`
      }`;
      const child = readFieldSpec(value.fields[index], childPath, depth + 1, budget, {
        requireName: true,
        priorNames,
      });
      if (!child.ok) return child;
      const childName = child.field.name as string;
      if (names.has(childName)) {
        return { ok: false, error: `${path} has duplicate field name “${childName}”.` };
      }
      names.add(childName);
      priorNames.add(childName);
      fields.push(child.field);
    }
    const field: CodecFieldSpec = { ...(name !== undefined ? { name } : {}), type, fields };
    if (endian) field.endian = endian;
    return { ok: true, field };
  }

  if (type === "switch") {
    if (!name) {
      return { ok: false, error: `${path} switch fields must have a name.` };
    }
    if (typeof value.on !== "string" || !value.on.trim()) {
      return { ok: false, error: `${path}.on must name an earlier sibling field.` };
    }
    const on = value.on.trim();
    if (!options.priorNames?.has(on)) {
      return {
        ok: false,
        error: `${path}.on refers to “${on}”, which is not an earlier sibling field.`,
      };
    }
    if (!isRecord(value.cases) || Object.keys(value.cases).length === 0) {
      return { ok: false, error: `${path}.cases must contain at least one case.` };
    }
    const caseKeys = Object.keys(value.cases);
    if (caseKeys.length > MAX_CODEC_CASES) {
      return { ok: false, error: `${path}.cases can contain at most ${MAX_CODEC_CASES} entries.` };
    }
    const cases: Record<string, CodecFieldSpec> = {};
    for (const key of caseKeys) {
      if (!key || key.length > MAX_CODEC_NAME_LENGTH) {
        return {
          ok: false,
          error: `${path}.cases keys must be 1–${MAX_CODEC_NAME_LENGTH} characters.`,
        };
      }
      if (key.trim() !== key || hasControlCharacters(key) || RESERVED_CODEC_KEYS.has(key)) {
        return {
          ok: false,
          error: `${path}.cases keys cannot include control characters, surrounding whitespace, or reserved names.`,
        };
      }
      const parsed = readFieldSpec(value.cases[key], `${path}.cases["${key}"]`, depth + 1, budget, {
        requireName: false,
      });
      if (!parsed.ok) return parsed;
      cases[key] = parsed.field;
    }
    let fallback: CodecFieldSpec | null = null;
    if (value.default !== undefined && value.default !== null) {
      const parsed = readFieldSpec(value.default, `${path}.default`, depth + 1, budget, {
        requireName: false,
      });
      if (!parsed.ok) return parsed;
      fallback = parsed.field;
    }
    const field: CodecFieldSpec = { name, type, on, cases };
    if (fallback) field.default = fallback;
    return { ok: true, field };
  }

  return { ok: false, error: `${path}.type “${type}” is not a known codec field type.` };
}
