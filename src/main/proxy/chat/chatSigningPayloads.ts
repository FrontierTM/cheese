import { createHash } from "node:crypto";
import { concat, i8, i32, i64, type SeenMessage, uuidBytes } from "./chatSigningState";

export function buildSessionsSignable(options: {
  senderUuid: string;
  sessionUUID: string;
  index: number;
  message: string;
  timestamp: bigint;
  salt: bigint;
  acknowledgements?: readonly Buffer[];
}): Buffer {
  const messageBytes = Buffer.from(options.message, "utf8");
  const acknowledgements = options.acknowledgements ?? [];
  const ackPart =
    acknowledgements.length > 0
      ? concat(i32(acknowledgements.length), Buffer.concat([...acknowledgements]))
      : i32(0);
  return concat(
    i32(1),
    uuidBytes(options.senderUuid),
    uuidBytes(options.sessionUUID),
    i32(options.index),
    i64(options.salt),
    i64(options.timestamp / 1000n),
    i32(messageBytes.length),
    messageBytes,
    ackPart,
  );
}

export function buildChainedSignable(options: {
  senderUuid: string;
  message: string;
  timestamp: bigint;
  salt: bigint;
  preview?: string;
  previousOwnSignature?: Buffer;
  previousSeen?: readonly (SeenMessage | undefined)[];
}): Buffer {
  const messageBytes = Buffer.from(options.message, "utf8");
  const hash = createHash("sha256");
  hash.update(concat(i64(options.salt), i64(options.timestamp / 1000n), messageBytes, i8(70)));
  if (options.preview) hash.update(options.preview);
  for (const entry of options.previousSeen ?? []) {
    if (!entry) continue;
    hash.update(concat(i8(70), uuidBytes(entry.sender), entry.signature));
  }
  return concat(
    options.previousOwnSignature ?? Buffer.alloc(0),
    uuidBytes(options.senderUuid),
    hash.digest(),
  );
}

export function buildLegacySignable(options: {
  senderUuid: string;
  message: string;
  timestamp: bigint;
  salt: bigint;
}): Buffer {
  return concat(
    i64(options.salt),
    uuidBytes(options.senderUuid),
    i64(options.timestamp / 1000n),
    Buffer.from(JSON.stringify({ text: options.message }), "utf8"),
  );
}
