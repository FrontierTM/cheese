import { randomBytes } from "node:crypto";
import { stripUuidDashes } from "@/main/protocol/catalog";

export interface SeenMessage {
  sender: string;
  signature: Buffer;
}

export function i8(value: number): Buffer {
  return Buffer.from([value & 0xff]);
}

export function i32(value: number): Buffer {
  const buffer = Buffer.alloc(4);
  buffer.writeInt32BE(value);
  return buffer;
}

export function i64(value: bigint): Buffer {
  const buffer = Buffer.alloc(8);
  buffer.writeBigInt64BE(value);
  return buffer;
}

export function uuidBytes(uuid: string): Buffer {
  const hex = stripUuidDashes(uuid);
  if (!/^[0-9a-f]{32}$/i.test(hex)) return Buffer.alloc(16);
  return Buffer.from(hex, "hex");
}

export function toBigInt(value: unknown, fallback: bigint): bigint {
  if (typeof value === "bigint") return value;
  if (typeof value === "number" && Number.isFinite(value)) return BigInt(Math.trunc(value));
  if (typeof value === "string" && /^-?\d+$/.test(value.trim())) return BigInt(value.trim());
  return fallback;
}

export function toBuffer(value: unknown): Buffer {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value);
  return Buffer.alloc(0);
}

export function concat(...parts: Buffer[]): Buffer {
  return Buffer.concat(parts);
}

export function randomSalt(): bigint {
  return randomBytes(8).readBigInt64BE(0);
}

export class SessionLastSeen {
  readonly capacity = 20;
  offset = 0;
  pending = 0;
  private readonly slots: Array<{ pending: boolean; signature: Buffer } | null | undefined> = [];

  push(signature: Buffer): boolean {
    if (!signature || signature.length === 0) return false;
    this.slots[this.offset] = { pending: true, signature };
    this.offset = (this.offset + 1) % this.capacity;
    this.pending += 1;
    return true;
  }

  getAcknowledgements(): { acknowledged: Buffer; acknowledgements: Buffer[] } {
    let bits = 0;
    const acknowledgements: Buffer[] = [];
    for (let index = 0; index < this.capacity; index += 1) {
      const slot = (this.offset + index) % this.capacity;
      const message = this.slots[slot];
      if (message) {
        bits |= 1 << index;
        acknowledgements.push(message.signature);
        message.pending = false;
      }
    }
    const bitset = Buffer.alloc(3);
    bitset[0] = bits & 0xff;
    bitset[1] = (bits >> 8) & 0xff;
    bitset[2] = (bits >> 16) & 0xff;
    return { acknowledged: bitset, acknowledgements };
  }

  /** NMP's computeChatChecksum over the raw ring slots in index order. */
  checksum(): number {
    if (this.slots.length === 0) return 1;
    let checksum = 1;
    for (const message of this.slots) {
      if (!message?.signature) continue;
      let signatureHash = 1;
      for (const byte of message.signature) {
        signatureHash = (31 * signatureHash + byte) & 0xffffffff;
      }
      checksum = (31 * checksum + signatureHash) & 0xffffffff;
    }
    const result = checksum & 0xff;
    return result === 0 ? 1 : result;
  }

  hide(signature: Buffer): void {
    for (let index = 0; index < this.slots.length; index += 1) {
      const message = this.slots[index];
      if (message?.pending && message.signature.equals(signature)) {
        this.slots[index] = null;
      }
    }
  }
}

export class ChainedLastSeen {
  readonly capacity = 5;
  pending = 0;
  readonly entries: Array<SeenMessage | undefined> = [];

  push(message: SeenMessage): boolean {
    if (!message?.signature || message.signature.length === 0) return false;
    let last = this.entries[0];
    this.entries[0] = message;
    if (last && last.sender !== message.sender) {
      for (let index = 1; index < this.capacity; index += 1) {
        const current = this.entries[index];
        this.entries[index] = last;
        last = current;
        if (!current || current.sender === message.sender) break;
      }
    }
    return true;
  }

  previousMessages(): Array<{ messageSender: string; messageSignature: Buffer }> {
    const previous: Array<{ messageSender: string; messageSignature: Buffer }> = [];
    for (const entry of this.entries) {
      if (!entry) continue;
      previous.push({ messageSender: entry.sender, messageSignature: entry.signature });
    }
    return previous;
  }
}
