const UTF8_DECODER = new TextDecoder();

/** Cursor-based big-endian reader for Minecraft protocol payloads. */
export class ByteReader {
  readonly bytes: Uint8Array;
  offset: number;

  constructor(bytes: Uint8Array, offset = 0) {
    this.bytes = bytes;
    this.offset = offset;
  }

  get remaining(): number {
    return this.bytes.length - this.offset;
  }

  ensure(count: number): void {
    if (!Number.isFinite(count) || count < 0 || this.offset + count > this.bytes.length) {
      throw new Error(`Unexpected end of packet (needed ${count} bytes at ${this.offset})`);
    }
  }

  skip(count: number): void {
    this.ensure(count);
    this.offset += count;
  }

  u8(): number {
    this.ensure(1);
    const value = this.bytes[this.offset] ?? 0;
    this.offset += 1;
    return value;
  }

  i8(): number {
    const value = this.u8();
    return value >= 0x80 ? value - 0x100 : value;
  }

  bool(): boolean {
    return this.u8() !== 0;
  }

  u16(): number {
    this.ensure(2);
    const value = ((this.bytes[this.offset] ?? 0) << 8) | (this.bytes[this.offset + 1] ?? 0);
    this.offset += 2;
    return value >>> 0;
  }

  i16(): number {
    const value = this.u16();
    return value >= 0x8000 ? value - 0x10000 : value;
  }

  u32(): number {
    this.ensure(4);
    const value =
      ((this.bytes[this.offset] ?? 0) * 0x1000000 +
        ((this.bytes[this.offset + 1] ?? 0) << 16) +
        ((this.bytes[this.offset + 2] ?? 0) << 8) +
        (this.bytes[this.offset + 3] ?? 0)) >>>
      0;
    this.offset += 4;
    return value;
  }

  i32(): number {
    return this.u32() | 0;
  }

  f32(): number {
    this.ensure(4);
    const view = new DataView(this.bytes.buffer, this.bytes.byteOffset + this.offset, 4);
    this.offset += 4;
    return view.getFloat32(0, false);
  }

  f64(): number {
    this.ensure(8);
    const view = new DataView(this.bytes.buffer, this.bytes.byteOffset + this.offset, 8);
    this.offset += 8;
    return view.getFloat64(0, false);
  }

  varInt(): number {
    let value = 0;
    let shift = 0;
    for (let index = 0; index < 5; index += 1) {
      const byte = this.u8();
      value |= (byte & 0x7f) << shift;
      if ((byte & 0x80) === 0) return value | 0;
      shift += 7;
    }
    return value | 0;
  }

  string(): string {
    const length = this.varInt();
    if (length < 0) throw new Error("Negative string length");
    const start = this.offset;
    this.skip(length);
    return UTF8_DECODER.decode(this.bytes.subarray(start, start + length));
  }

  bytesSlice(count: number): Uint8Array {
    const length = Math.max(0, Math.trunc(count));
    this.ensure(length);
    const slice = this.bytes.subarray(this.offset, this.offset + length);
    this.offset += length;
    return slice;
  }

  /** Read `count` big-endian i64 values as [low, high] 32-bit word pairs. */
  readLongWords(count: number): Uint32Array {
    this.ensure(count * 8);
    const words = new Uint32Array(count * 2);
    for (let index = 0; index < count; index += 1) {
      const high = this.u32();
      words[index * 2] = this.u32();
      words[index * 2 + 1] = high;
    }
    return words;
  }
}

function skipNbtString(reader: ByteReader): void {
  const length = reader.u16();
  reader.skip(length);
}

function skipNbtPayload(reader: ByteReader, type: number): void {
  switch (type) {
    case 0:
      return;
    case 1:
      reader.skip(1);
      return;
    case 2:
      reader.skip(2);
      return;
    case 3:
      reader.skip(4);
      return;
    case 4:
      reader.skip(8);
      return;
    case 5:
      reader.skip(4);
      return;
    case 6:
      reader.skip(8);
      return;
    case 7: {
      const length = reader.i32();
      if (length < 0) throw new Error("Negative NBT byte array length");
      reader.skip(length);
      return;
    }
    case 8:
      skipNbtString(reader);
      return;
    case 9: {
      const elementType = reader.u8();
      const length = reader.i32();
      if (length < 0) throw new Error("Negative NBT list length");
      if (elementType === 0) return;
      for (let index = 0; index < length; index += 1) {
        skipNbtPayload(reader, elementType);
      }
      return;
    }
    case 10: {
      for (;;) {
        const childType = reader.u8();
        if (childType === 0) return;
        skipNbtString(reader);
        skipNbtPayload(reader, childType);
      }
    }
    case 11: {
      const length = reader.i32();
      if (length < 0) throw new Error("Negative NBT int array length");
      reader.skip(length * 4);
      return;
    }
    case 12: {
      const length = reader.i32();
      if (length < 0) throw new Error("Negative NBT long array length");
      reader.skip(length * 8);
      return;
    }
    default:
      throw new Error(`Unsupported NBT tag type ${type}`);
  }
}

/** Skip one named root NBT tag (type byte, name, payload). */
export function skipNbt(reader: ByteReader): void {
  const type = reader.u8();
  if (type === 0) return;
  skipNbtString(reader);
  skipNbtPayload(reader, type);
}

/** Skip one 1.20.2+ anonymous root NBT tag (type byte, payload, no name). */
export function skipAnonymousNbt(reader: ByteReader): void {
  const type = reader.u8();
  if (type === 0) return;
  skipNbtPayload(reader, type);
}

/** Decode a hex string (optional 0x prefix, whitespace allowed, truncation marker tolerated). */
export function decodeHexBytes(hex: string): Uint8Array {
  let cleaned = hex.trim();
  if (cleaned.startsWith("0x") || cleaned.startsWith("0X")) cleaned = cleaned.slice(2);
  const ellipsis = cleaned.search(/[^0-9a-fA-F\s]/);
  if (ellipsis >= 0) cleaned = cleaned.slice(0, ellipsis);
  cleaned = cleaned.replace(/\s+/g, "");
  if (cleaned.length % 2 === 1) cleaned = cleaned.slice(0, -1);
  const length = cleaned.length / 2;
  const bytes = new Uint8Array(length);
  for (let index = 0; index < length; index += 1) {
    bytes[index] = Number.parseInt(cleaned.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

/**
 * Best-effort byte extraction from decoded JSON values: raw Uint8Array/ArrayBuffer,
 * numeric arrays, Node Buffer JSON shape, and the sanitized `0x...` strings
 * produced by Cheese previews.
 */
export function bytesFromUnknown(value: unknown): Uint8Array | null {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return new Uint8Array(0);
    const bytes = new Uint8Array(value.length);
    for (let index = 0; index < value.length; index += 1) {
      const entry = value[index];
      if (typeof entry !== "number" || !Number.isFinite(entry)) return null;
      bytes[index] = entry & 0xff;
    }
    return bytes;
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (record.type === "Buffer" || Array.isArray(record.data)) {
      if (Array.isArray(record.data)) return bytesFromUnknown(record.data);
    }
    if (typeof record.data === "string") return decodeHexBytes(record.data);
    return null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return new Uint8Array(0);
    if (/^(?:0x)?[0-9a-fA-F\s]+(?:[^0-9a-fA-F\s].*)?$/.test(trimmed)) {
      return decodeHexBytes(trimmed);
    }
  }
  return null;
}

/** Extract the advertised byte count from a sanitized Cheese buffer string. */
export function advertisedByteLength(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const match = /\((\d+)\s+bytes\)/.exec(value);
  if (!match?.[1]) return null;
  const length = Number(match[1]);
  return Number.isFinite(length) ? length : null;
}
