export interface MinecraftVersionNumber {
  major: number;
  minor: number;
  patch: number;
}

const SNAPSHOT_VERSIONS: Readonly<Record<string, string>> = {
  "15w40b": "1.9",
  "16w20a": "1.10",
  "16w35a": "1.11",
  "17w15a": "1.12",
  "17w18b": "1.12",
  "17w50a": "1.13",
  "20w13b": "1.16",
  "20w14a": "1.16",
  "21w07a": "1.17",
};

/** Parse a Minecraft version label (release, vendor alias, or known snapshot). */
export function parseMinecraftVersion(version: string): MinecraftVersionNumber {
  const normalized = SNAPSHOT_VERSIONS[version] ?? version;
  const match = /^(\d+)\.(\d+)(?:\.(\d+))?/.exec(normalized);
  if (!match) {
    // Unknown snapshot labels: infer the release family from the snapshot year.
    const snapshot = /^(\d{2})w\d{2}/.exec(normalized);
    const year = snapshot?.[1] ? Number(snapshot[1]) : 21;
    const minor =
      year <= 17
        ? 12
        : year <= 19
          ? 14
          : year <= 20
            ? 16
            : year <= 21
              ? 17
              : year <= 22
                ? 19
                : year <= 23
                  ? 20
                  : 21;
    return { major: 1, minor, patch: year >= 24 ? 4 : 0 };
  }
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: match[3] ? Number(match[3]) : 0,
  };
}

export function compareMinecraftVersions(a: string, b: string): number {
  const left = parseMinecraftVersion(a);
  const right = parseMinecraftVersion(b);
  return left.major - right.major || left.minor - right.minor || left.patch - right.patch;
}

export function isMinecraftVersionAtLeast(version: string, minimum: string): boolean {
  return compareMinecraftVersions(version, minimum) >= 0;
}

export type ChunkFormatFamily =
  | "1.7"
  | "1.8"
  | "1.9-1.12"
  | "1.13"
  | "1.14"
  | "1.15"
  | "1.16"
  | "1.17"
  | "1.18-1.21.4"
  | "1.21.5+";

export function chunkFormatFamily(version: string): ChunkFormatFamily {
  if (!isMinecraftVersionAtLeast(version, "1.8")) return "1.7";
  if (!isMinecraftVersionAtLeast(version, "1.9")) return "1.8";
  if (!isMinecraftVersionAtLeast(version, "1.13")) return "1.9-1.12";
  if (!isMinecraftVersionAtLeast(version, "1.14")) return "1.13";
  if (!isMinecraftVersionAtLeast(version, "1.15")) return "1.14";
  if (!isMinecraftVersionAtLeast(version, "1.16")) return "1.15";
  if (!isMinecraftVersionAtLeast(version, "1.17")) return "1.16";
  if (!isMinecraftVersionAtLeast(version, "1.18")) return "1.17";
  if (!isMinecraftVersionAtLeast(version, "1.21.5")) return "1.18-1.21.4";
  return "1.21.5+";
}
