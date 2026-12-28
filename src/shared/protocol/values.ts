/** Property name used to tag BigInt and byte values in editable JSON payloads. */
export const CHEESE_VALUE_TAG = "$cheese";

/**
 * NMP decodes 64-bit integers as array subclasses whose `valueOf()` returns a
 * BigInt (protodef Long). Read that primitive without confusing ordinary arrays.
 */
export function readProtodefLong(value: unknown): bigint | null {
  if (!Array.isArray(value)) return null;
  try {
    const primitive = (value as { valueOf(): unknown }).valueOf();
    return typeof primitive === "bigint" ? primitive : null;
  } catch {
    return null;
  }
}
