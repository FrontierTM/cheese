/**
 * Compiler/interpreter datatype for Minecraft's length-prefixed optional NBT.
 *
 * The wire format is a VarInt byte length followed by an anonymous NBT payload.
 * An absent optional payload is represented as a single TAG_End (0x00) byte,
 * so it is encoded as length 1 followed by 0x00. This is used by packets such
 * as `custom_click_action`, whose payload is produced by
 * `ByteBufCodecs.optionalTagCodec(...).apply(lengthPrefixed(65536))` in vanilla.
 */

interface NbtProtoLike {
  createPacketBuffer(type: string, value: unknown): Buffer;
  parsePacketBuffer(
    type: string,
    buffer: Buffer,
    offset?: number,
  ): { data: unknown; metadata: { size: number } };
  sizeOf(value: unknown, type: string): number;
}

interface NbtModuleLike {
  proto: NbtProtoLike;
}

type NativeRead = (buffer: Buffer, offset: number) => { value: unknown; size: number };
type NativeWrite = (value: unknown, buffer: Buffer, offset: number) => number;
type NativeSizeOf = (value: unknown) => number;

const MAX_NBT_PAYLOAD = 65_536;

function encodeVarInt(value: number): Buffer {
  const bytes: number[] = [];
  let remaining = value >>> 0;
  do {
    let byte = remaining & 0x7f;
    remaining >>>= 7;
    if (remaining !== 0) byte |= 0x80;
    bytes.push(byte);
  } while (remaining !== 0);
  return Buffer.from(bytes);
}

function encodeVarIntSize(value: number): number {
  let remaining = value >>> 0;
  let size = 1;
  while (remaining >= 0x80) {
    remaining >>>= 7;
    size += 1;
  }
  return size;
}

function readVarInt(buffer: Uint8Array, offset: number): { value: number; size: number } {
  let value = 0;
  let size = 0;
  while (size < 5) {
    const byte = buffer[offset + size];
    if (byte === undefined) {
      throw new Error("Unexpected end of buffer while reading NBT payload length.");
    }
    value |= (byte & 0x7f) << (7 * size);
    size += 1;
    if ((byte & 0x80) === 0) return { value: value >>> 0, size };
  }
  throw new Error("NBT payload length VarInt is too large.");
}

function isAbsentNbt(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  return typeof value === "object" && (value as { type?: unknown }).type === "end";
}

export function createLengthPrefixedNbtTypes(nbt: NbtModuleLike): {
  compiler: {
    Read: Record<string, ["native", NativeRead]>;
    Write: Record<string, ["native", NativeWrite]>;
    SizeOf: Record<string, ["native", NativeSizeOf]>;
  };
  interpreter: Record<string, [NativeRead, NativeWrite, NativeSizeOf]>;
} {
  const proto = nbt.proto;

  const read: NativeRead = (buffer, offset) => {
    const prefix = readVarInt(buffer, offset);
    const payloadStart = offset + prefix.size;
    const payloadLength = prefix.value;
    if (payloadLength > MAX_NBT_PAYLOAD) {
      throw new Error(`NBT payload length ${payloadLength} exceeds maximum ${MAX_NBT_PAYLOAD}.`);
    }
    const payloadEnd = payloadStart + payloadLength;
    if (payloadEnd > buffer.length) {
      throw new Error(
        `NBT payload length ${payloadLength} exceeds remaining buffer size ${Math.max(0, buffer.length - payloadStart)}.`,
      );
    }
    if (payloadLength === 0) {
      return { value: undefined, size: prefix.size };
    }
    if (payloadLength === 1 && buffer[payloadStart] === 0) {
      return { value: undefined, size: prefix.size + 1 };
    }
    const payload = buffer.subarray(payloadStart, payloadEnd);
    const parsed = proto.parsePacketBuffer("anonymousNbt", payload);
    return { value: parsed.data, size: prefix.size + payloadLength };
  };

  const write: NativeWrite = (value, buffer, offset) => {
    const payload = isAbsentNbt(value)
      ? Buffer.from([0])
      : proto.createPacketBuffer("anonymousNbt", value);
    if (payload.length > MAX_NBT_PAYLOAD) {
      throw new Error(`NBT payload length ${payload.length} exceeds maximum ${MAX_NBT_PAYLOAD}.`);
    }
    const prefix = encodeVarInt(payload.length);
    prefix.copy(buffer, offset);
    payload.copy(buffer, offset + prefix.length);
    return offset + prefix.length + payload.length;
  };

  const sizeOf: NativeSizeOf = (value) => {
    const payloadSize = isAbsentNbt(value) ? 1 : proto.sizeOf(value, "anonymousNbt");
    if (payloadSize > MAX_NBT_PAYLOAD) {
      throw new Error(`NBT payload length ${payloadSize} exceeds maximum ${MAX_NBT_PAYLOAD}.`);
    }
    return encodeVarIntSize(payloadSize) + payloadSize;
  };

  return {
    compiler: {
      Read: { anonLengthPrefixedNbt: ["native", read] },
      Write: { anonLengthPrefixedNbt: ["native", write] },
      SizeOf: { anonLengthPrefixedNbt: ["native", sizeOf] },
    },
    interpreter: { anonLengthPrefixedNbt: [read, write, sizeOf] },
  };
}
