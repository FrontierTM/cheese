type PacketRecord = Record<string, unknown>;

export function recordOf(value: unknown): PacketRecord {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as PacketRecord) : {};
}

export function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? Math.trunc(value) : null;
}
