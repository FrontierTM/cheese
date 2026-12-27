/** Compact payload size, e.g. `512 B`, `1.5 KB`, `7 KB`, `2.41 MB`. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) {
    const kb = bytes / 1024;
    const text = kb.toFixed(bytes < 10 * 1024 ? 1 : 0);
    if (Number(text) < 1024) return `${text} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/** `0x1A`-style packet id with at least two uppercase hex digits. */
export function formatPacketId(packetId: number): string {
  return `0x${packetId.toString(16).toUpperCase().padStart(2, "0")}`;
}
