import { type CodecCount, MAX_CODEC_BYTES } from "@shared/codecs";

/** Global cap on decoded values per payload, independent of the number of bytes. */
const MAX_DECODE_STEPS = 1_000_000;

export class CodecDecodeError extends Error {
  constructor(
    message: string,
    readonly offset: number,
  ) {
    super(message);
    this.name = "CodecDecodeError";
  }
}

export class CodecReader {
  offset = 0;
  steps = 0;
  private readonly data: Buffer;

  constructor(data: Buffer) {
    this.data = data;
  }

  get length(): number {
    return this.data.length;
  }

  remaining(): number {
    return this.data.length - this.offset;
  }

  step(path: string): void {
    this.steps += 1;
    if (this.steps > MAX_DECODE_STEPS) {
      throw new CodecDecodeError(`${path}: decode step limit exceeded`, this.offset);
    }
  }

  ensure(count: number, path: string): void {
    if (!Number.isSafeInteger(count) || count < 0) {
      throw new CodecDecodeError(`${path}: invalid byte count`, this.offset);
    }
    if (this.offset + count > this.data.length) {
      throw new CodecDecodeError(
        `${path}: needs ${count} more byte${count === 1 ? "" : "s"} at offset ${this.offset}, only ${this.remaining()} left`,
        this.offset,
      );
    }
  }

  u8(path: string): number {
    this.ensure(1, path);
    const value = this.data.readUInt8(this.offset);
    this.offset += 1;
    return value;
  }

  i8(path: string): number {
    this.ensure(1, path);
    const value = this.data.readInt8(this.offset);
    this.offset += 1;
    return value;
  }

  u16(path: string, endian: "be" | "le"): number {
    this.ensure(2, path);
    const value =
      endian === "le" ? this.data.readUInt16LE(this.offset) : this.data.readUInt16BE(this.offset);
    this.offset += 2;
    return value;
  }

  i16(path: string, endian: "be" | "le"): number {
    this.ensure(2, path);
    const value =
      endian === "le" ? this.data.readInt16LE(this.offset) : this.data.readInt16BE(this.offset);
    this.offset += 2;
    return value;
  }

  u32(path: string, endian: "be" | "le"): number {
    this.ensure(4, path);
    const value =
      endian === "le" ? this.data.readUInt32LE(this.offset) : this.data.readUInt32BE(this.offset);
    this.offset += 4;
    return value;
  }

  i32(path: string, endian: "be" | "le"): number {
    this.ensure(4, path);
    const value =
      endian === "le" ? this.data.readInt32LE(this.offset) : this.data.readInt32BE(this.offset);
    this.offset += 4;
    return value;
  }

  u64(path: string, endian: "be" | "le"): string {
    this.ensure(8, path);
    const value =
      endian === "le"
        ? this.data.readBigUInt64LE(this.offset)
        : this.data.readBigUInt64BE(this.offset);
    this.offset += 8;
    return value.toString(10);
  }

  i64(path: string, endian: "be" | "le"): string {
    this.ensure(8, path);
    const value =
      endian === "le"
        ? this.data.readBigInt64LE(this.offset)
        : this.data.readBigInt64BE(this.offset);
    this.offset += 8;
    return value.toString(10);
  }

  f32(path: string, endian: "be" | "le"): number {
    this.ensure(4, path);
    const value =
      endian === "le" ? this.data.readFloatLE(this.offset) : this.data.readFloatBE(this.offset);
    this.offset += 4;
    return value;
  }

  f64(path: string, endian: "be" | "le"): number {
    this.ensure(8, path);
    const value =
      endian === "le" ? this.data.readDoubleLE(this.offset) : this.data.readDoubleBE(this.offset);
    this.offset += 8;
    return value;
  }

  bytes(count: number, path: string): Buffer {
    if (count > MAX_CODEC_BYTES) {
      throw new CodecDecodeError(
        `${path}: byte count ${count} exceeds limit ${MAX_CODEC_BYTES}`,
        this.offset,
      );
    }
    this.ensure(count, path);
    const value = Buffer.from(this.data.subarray(this.offset, this.offset + count));
    this.offset += count;
    return value;
  }

  rest(_path: string): Buffer {
    const value = Buffer.from(this.data.subarray(this.offset));
    this.offset = this.data.length;
    return value;
  }

  indexOfZero(): number {
    return this.data.indexOf(0, this.offset);
  }

  slice(length: number): Buffer {
    return this.data.subarray(this.offset, this.offset + length);
  }

  varint(path: string): number {
    let result = 0;
    for (let index = 0; index < 5; index += 1) {
      const byte = this.u8(path);
      result |= (byte & 0x7f) << (7 * index);
      if ((byte & 0x80) === 0) return result >>> 0;
    }
    throw new CodecDecodeError(`${path}: VarInt is longer than 5 bytes`, this.offset);
  }

  varlong(path: string): bigint {
    let result = 0n;
    for (let index = 0; index < 10; index += 1) {
      const byte = this.u8(path);
      result |= BigInt(byte & 0x7f) << BigInt(7 * index);
      if ((byte & 0x80) === 0) return result;
    }
    throw new CodecDecodeError(`${path}: VarLong is longer than 10 bytes`, this.offset);
  }

  count(spec: CodecCount, endian: "be" | "le", path: string): number {
    if (typeof spec === "number") return spec;
    switch (spec) {
      case "u8":
        return this.u8(path);
      case "u16":
        return this.u16(path, endian);
      case "u32":
        return this.u32(path, endian);
      case "varint":
        return this.varint(path);
      case "varlong": {
        const value = this.varlong(path);
        if (value > BigInt(Number.MAX_SAFE_INTEGER)) {
          throw new CodecDecodeError(`${path}: count is too large`, this.offset);
        }
        return Number(value);
      }
    }
  }
}

export function readCount(
  spec: CodecCount | undefined,
  endian: "be" | "le",
  path: string,
  reader: CodecReader,
  max: number,
): number {
  if (spec === undefined) {
    throw new CodecDecodeError(`${path}: count is missing`, reader.offset);
  }
  const count = reader.count(spec, endian, `${path}.count`);
  if (!Number.isSafeInteger(count) || count < 0 || count > max) {
    throw new CodecDecodeError(`${path}: count ${count} exceeds limit ${max}`, reader.offset);
  }
  return count;
}

export function formatUuid(bytes: Buffer): string {
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Decode Java's modified UTF-8 (`DataInput.readUTF`): C0 80 for NUL and 3-byte surrogates. */
export function decodeJavaModifiedUtf8(bytes: Buffer, path: string): string {
  const units: number[] = [];
  let index = 0;
  while (index < bytes.length) {
    const first = bytes[index] ?? 0;
    if ((first & 0x80) === 0) {
      units.push(first);
      index += 1;
    } else if ((first & 0xe0) === 0xc0) {
      const second = bytes[index + 1];
      if (second === undefined || (second & 0xc0) !== 0x80) {
        throw new CodecDecodeError(`${path}: invalid modified UTF-8 sequence`, index);
      }
      units.push(((first & 0x1f) << 6) | (second & 0x3f));
      index += 2;
    } else if ((first & 0xf0) === 0xe0) {
      const second = bytes[index + 1];
      const third = bytes[index + 2];
      if (
        second === undefined ||
        third === undefined ||
        (second & 0xc0) !== 0x80 ||
        (third & 0xc0) !== 0x80
      ) {
        throw new CodecDecodeError(`${path}: invalid modified UTF-8 sequence`, index);
      }
      units.push(((first & 0x0f) << 12) | ((second & 0x3f) << 6) | (third & 0x3f));
      index += 3;
    } else {
      throw new CodecDecodeError(`${path}: invalid modified UTF-8 lead byte`, index);
    }
  }
  let result = "";
  for (let offset = 0; offset < units.length; offset += 4096) {
    result += String.fromCharCode(...units.slice(offset, offset + 4096));
  }
  return result;
}
