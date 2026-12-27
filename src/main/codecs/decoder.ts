import {
  type CodecFieldSpec,
  MAX_CODEC_ARRAY_ITEMS,
  MAX_CODEC_BYTES,
  MAX_CODEC_STRING_BYTES,
} from "@shared/codecs";
import {
  CodecDecodeError,
  CodecReader,
  decodeJavaModifiedUtf8,
  formatUuid,
  readCount,
} from "./codecReader";

export type CodecDecodeResult =
  | {
      ok: true;
      value: Record<string, unknown>;
      consumed: number;
      remaining: number;
    }
  | { ok: false; error: string; offset: number };

const MAX_SWITCH_KEY_LENGTH = 128;

function readPrimitive(spec: CodecFieldSpec, reader: CodecReader, path: string): unknown {
  reader.step(path);
  const endian = spec.endian === "le" ? ("le" as const) : ("be" as const);
  switch (spec.type) {
    case "u8":
      return reader.u8(path);
    case "i8":
      return reader.i8(path);
    case "u16":
      return reader.u16(path, endian);
    case "i16":
      return reader.i16(path, endian);
    case "u32":
      return reader.u32(path, endian);
    case "i32":
      return reader.i32(path, endian);
    case "u64":
      return reader.u64(path, endian);
    case "i64":
      return reader.i64(path, endian);
    case "f32":
      return reader.f32(path, endian);
    case "f64":
      return reader.f64(path, endian);
    case "bool":
      return reader.u8(path) !== 0;
    case "varint":
      return reader.varint(path);
    case "varlong":
      return reader.varlong(path).toString(10);
    case "uuid": {
      reader.ensure(16, path);
      const bytes = reader.bytes(16, path);
      return formatUuid(bytes);
    }
    case "string": {
      const length = reader.varint(path);
      if (length > MAX_CODEC_STRING_BYTES) {
        throw new CodecDecodeError(
          `${path}: string length ${length} exceeds limit ${MAX_CODEC_STRING_BYTES}`,
          reader.offset,
        );
      }
      return reader.bytes(length, path).toString("utf8");
    }
    case "cstring": {
      const terminator = reader.indexOfZero();
      const end = terminator >= 0 ? terminator : reader.length;
      const length = end - reader.offset;
      if (length > MAX_CODEC_STRING_BYTES) {
        throw new CodecDecodeError(
          `${path}: string length ${length} exceeds limit ${MAX_CODEC_STRING_BYTES}`,
          reader.offset,
        );
      }
      reader.ensure(length, path);
      const text = reader.slice(length).toString("utf8");
      reader.offset += length;
      if (terminator >= 0) reader.offset += 1;
      return text;
    }
    case "utf": {
      const length = reader.u16(path, endian);
      if (length > MAX_CODEC_STRING_BYTES) {
        throw new CodecDecodeError(
          `${path}: string length ${length} exceeds limit ${MAX_CODEC_STRING_BYTES}`,
          reader.offset,
        );
      }
      return decodeJavaModifiedUtf8(reader.bytes(length, path), path);
    }
    case "bytes": {
      const length = readCount(spec.count, endian, path, reader, MAX_CODEC_BYTES);
      return reader.bytes(length, path);
    }
    case "rest":
      return reader.rest(path);
    case "nulList": {
      const text = reader.rest(path).toString("utf8");
      if (!text) return [];
      return text.split("\u0000").filter((entry) => entry.length > 0);
    }
    default:
      throw new CodecDecodeError(
        `${path}: unsupported primitive type “${spec.type}”`,
        reader.offset,
      );
  }
}

function readValue(
  spec: CodecFieldSpec,
  reader: CodecReader,
  path: string,
  context?: Record<string, unknown>,
): unknown {
  reader.step(path);
  const endian = spec.endian === "le" ? ("le" as const) : ("be" as const);
  switch (spec.type) {
    case "array": {
      const count = readCount(spec.count, endian, path, reader, MAX_CODEC_ARRAY_ITEMS);
      const items: unknown[] = new Array(count);
      const itemSpec = spec.of;
      if (!itemSpec)
        throw new CodecDecodeError(`${path}: array schema is missing items`, reader.offset);
      for (let index = 0; index < count; index += 1) {
        items[index] = readValue(itemSpec, reader, `${path}[${index}]`);
      }
      return items;
    }
    case "struct": {
      const value: Record<string, unknown> = {};
      readStructInto(spec.fields ?? [], reader, value, path);
      return value;
    }
    case "optional": {
      const present = reader.u8(path) !== 0;
      if (!present) return null;
      if (!spec.of)
        throw new CodecDecodeError(`${path}: optional schema is missing`, reader.offset);
      return readValue(spec.of, reader, path);
    }
    case "switch": {
      const on = spec.on ?? "";
      const selector = context && Object.hasOwn(context, on) ? context[on] : undefined;
      const key =
        typeof selector === "string" ||
        typeof selector === "number" ||
        typeof selector === "boolean"
          ? String(selector)
          : selector === null || selector === undefined
            ? "null"
            : JSON.stringify(selector);
      const safeKey =
        key.length > MAX_SWITCH_KEY_LENGTH ? key.slice(0, MAX_SWITCH_KEY_LENGTH) : key;
      const chosen =
        spec.cases && Object.hasOwn(spec.cases, safeKey) ? spec.cases[safeKey] : spec.default;
      if (!chosen) return null;
      return readValue(chosen, reader, `${path}<${safeKey}>`);
    }
    default:
      return readPrimitive(spec, reader, path);
  }
}

function readFieldInto(
  spec: CodecFieldSpec,
  reader: CodecReader,
  target: Record<string, unknown>,
  path: string,
): void {
  const name = spec.name;
  const value = readValue(spec, reader, name ? `${path}.${name}` : path, target);
  if (name) target[name] = value;
}

function readStructInto(
  fields: readonly CodecFieldSpec[],
  reader: CodecReader,
  target: Record<string, unknown>,
  path: string,
): void {
  for (const field of fields) {
    readFieldInto(field, reader, target, path);
  }
}

/**
 * Decode one payload body with a validated field list. Synchronous and bounded;
 * failures return a readable message with byte offset and never throw.
 */
export function decodeCodecFields(
  fields: readonly CodecFieldSpec[],
  input: Uint8Array,
): CodecDecodeResult {
  const data = Buffer.isBuffer(input)
    ? input
    : Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  const reader = new CodecReader(data);
  try {
    const value: Record<string, unknown> = {};
    readStructInto(fields, reader, value, "payload");
    return {
      ok: true,
      value,
      consumed: reader.offset,
      remaining: reader.remaining(),
    };
  } catch (error) {
    if (error instanceof CodecDecodeError) {
      return { ok: false, error: error.message, offset: error.offset };
    }
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
      offset: reader.offset,
    };
  }
}
