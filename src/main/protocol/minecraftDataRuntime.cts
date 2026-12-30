/**
 * Slim runtime replacement for `minecraft-data`, used only when bundling the
 * main process (see scripts/build-protocol-runtime.ts). It exposes the subset
 * of the minecraft-data API that minecraft-protocol and Cheese use, backed by
 * the generated PC protocol pack (all Java versions from the package plus
 * vendored upstream branches). Tests and unbundled development use the real
 * package, and tests compare both implementations for parity.
 */
import { pcFeatures, pcProtocolVersions, protocolPack } from "./generated/protocolPack";
import { applyProtocolDataFixes } from "./protocolFixes";

interface VersionEntry {
  version: number;
  minecraftVersion: string;
  majorVersion: string;
  usesNetty?: boolean;
  dataVersion?: number;
}

interface VersionFile {
  version: number;
  minecraftVersion: string;
  majorVersion: string;
}

interface FeatureDefinition {
  name: string;
  version?: string;
  versions?: [string, string];
  values?: Array<{
    value: unknown;
    version?: string;
    versions?: [string, string];
  }>;
}

interface VersionObject {
  type: "pc";
  dataVersion?: number;
  version?: number;
  minecraftVersion?: string;
  majorVersion?: string;

  ">="(other: string): boolean;

  ">"(other: string): boolean;

  "<"(other: string): boolean;

  "<="(other: string): boolean;

  "=="(other: string): boolean;
}

const allVersions = (pcProtocolVersions as VersionEntry[]).map((entry, index) => ({
  ...entry,
  dataVersion: entry.dataVersion || -index,
}));

function buildIndex<K extends keyof VersionEntry>(entries: VersionEntry[], field: K) {
  const index: Record<string, VersionEntry> = {};
  for (const entry of entries) {
    index[String(entry[field])] = entry;
  }
  return index;
}

function buildNonUniqueIndex(entries: VersionEntry[], field: keyof VersionEntry) {
  const index: Record<string, VersionEntry[]> = {};
  for (const entry of entries) {
    const key = String(entry[field]);
    const bucket = index[key] ?? [];
    bucket.push(entry);
    index[key] = bucket;
  }
  return index;
}

const versionsByMinecraftVersion = {
  pc: buildIndex(allVersions, "minecraftVersion"),
  bedrock: {} as Record<string, VersionEntry>,
};

const versionsByMajorVersion = {
  pc: buildIndex([...allVersions].reverse(), "majorVersion"),
  bedrock: {} as Record<string, VersionEntry>,
};

// minecraft-data's Version constructor aliases "1.17.0"-style entries by their
// major version ("1.17"). Mirror that in the shared lookup index.
for (const versionObj of Object.values(versionsByMinecraftVersion.pc)) {
  if (versionObj.minecraftVersion.endsWith(".0")) {
    versionsByMinecraftVersion.pc[versionObj.majorVersion] = versionObj;
  }
}

const postNettyVersionsByProtocolVersion = {
  pc: buildNonUniqueIndex(
    allVersions.filter((entry) => entry.usesNetty),
    "version",
  ),
  bedrock: {} as Record<string, VersionEntry[]>,
};

const preNettyVersionsByProtocolVersion = {
  pc: buildNonUniqueIndex(
    allVersions.filter((entry) => !entry.usesNetty),
    "version",
  ),
  bedrock: {} as Record<string, VersionEntry[]>,
};

function makeVersion(version: string, majorVersion?: string): VersionObject {
  const entry = versionsByMinecraftVersion.pc[version];
  const dataVersion = entry?.dataVersion;
  const v1 = dataVersion ?? 0;
  const lookup = (other: string): number => {
    const match = versionsByMinecraftVersion.pc[other];
    if (!match) {
      throw new RangeError(`Version '${other}' not found for pc`);
    }
    return match.dataVersion ?? 0;
  };

  return {
    type: "pc",
    dataVersion,
    majorVersion,
    ">="(other: string) {
      return v1 >= lookup(other);
    },
    ">"(other: string) {
      return v1 > lookup(other);
    },
    "<"(other: string) {
      return v1 < lookup(other);
    },
    "<="(other: string) {
      return v1 <= lookup(other);
    },
    "=="(other: string) {
      return v1 === lookup(other);
    },
  };
}

const newestMajor: Record<string, VersionEntry> = {};
const oldestMajor: Record<string, VersionEntry> = {};
for (const entry of allVersions) {
  newestMajor[entry.majorVersion] ??= entry;
  oldestMajor[entry.majorVersion] = entry;
}

function removeMajorSuffix(value: string): string {
  if (!/^\d\.\d+_major$/.test(value)) {
    throw new Error(`Not a correct major version value: "${value}"`);
  }
  return value.replace("_major", "");
}

function createSupportFeature(versionObj: VersionObject): (name: string) => unknown {
  const isVersionInRange = (minVersion: string, maxVersion: string): boolean => {
    let min = minVersion;
    let max = maxVersion;
    if (min.endsWith("_major")) {
      const entry = oldestMajor[removeMajorSuffix(min)];
      if (!entry) return false;
      min = entry.minecraftVersion;
    }
    if (max.endsWith("_major")) {
      const entry = newestMajor[removeMajorSuffix(max)];
      if (!entry) return false;
      max = entry.minecraftVersion;
    } else if (max === "latest") {
      return versionObj[">="](min);
    }
    return versionObj[">="](min) && versionObj["<="](max);
  };

  const map: Record<string, unknown> = {};
  for (const feature of pcFeatures as FeatureDefinition[]) {
    try {
      if (feature.values) {
        for (const { value, versions, version } of feature.values) {
          if (version) {
            if (isVersionInRange(version, version)) map[feature.name] = value;
          } else if (versions && isVersionInRange(...versions)) {
            map[feature.name] = value;
          }
        }
      } else if (feature.version) {
        map[feature.name] = isVersionInRange(feature.version, feature.version);
      } else if (feature.versions) {
        map[feature.name] = isVersionInRange(feature.versions[0], feature.versions[1]);
      }
    } catch {
      // Features whose bounds are outside the PC protocol table cannot apply here.
    }
  }

  return (name: string) => map[name] || false;
}

interface SlimData {
  protocol: unknown;
  version: VersionObject;
  supportFeature: (name: string) => unknown;

  isOlderThan(version: string): boolean;

  isNewerOrEqualTo(version: string): boolean;

  loginPacket?: unknown;
  type: "pc";
}

interface ResolvedPackVersion {
  packKey: string;
  versionLabel: string;
}

const cache = new Map<string, SlimData>();

/**
 * Mirrors minecraft-data's `toMajor()` lookup: direct data bucket, then the
 * protocol-version table's minecraftVersion -> majorVersion mapping, then the
 * numeric protocol-version index, then major-version aliases. Pack entries are
 * keyed by minecraft-data's data bucket keys, so aliases such as 1.8.8 -> 1.8
 * and 1.7.10 -> 1.7 resolve to the same bundled data.
 */
function resolvePackVersion(input: string | number): ResolvedPackVersion | null {
  let raw = String(input);
  if (raw.startsWith("pe_")) raw = `bedrock_${raw.slice(3)}`;
  const parts = raw.split("_");
  const type = parts.length === 2 ? parts[0] : "pc";
  const version = parts.length === 2 ? (parts[1] ?? "") : raw;
  if (type !== "pc") return null;

  if (protocolPack[version]) return { packKey: version, versionLabel: version };

  const byMinecraftVersion = versionsByMinecraftVersion.pc[version];
  if (byMinecraftVersion) {
    if (protocolPack[byMinecraftVersion.majorVersion]) {
      return { packKey: byMinecraftVersion.majorVersion, versionLabel: version };
    }
    return null;
  }

  const postNetty = postNettyVersionsByProtocolVersion.pc[version];
  if (postNetty && postNetty.length > 0) {
    const noSnapshots = postNetty.filter((entry) => !/[a-zA-Z]/g.test(entry.minecraftVersion));
    const candidate = (noSnapshots[0] ?? postNetty[0])?.minecraftVersion;
    return candidate ? resolvePackVersion(candidate) : null;
  }

  const byMajorVersion = versionsByMajorVersion.pc[version];
  if (byMajorVersion) {
    if (protocolPack[byMajorVersion.minecraftVersion]) {
      return { packKey: byMajorVersion.minecraftVersion, versionLabel: version };
    }
    return null;
  }

  return null;
}

function minecraftData(versionInput: string | number): SlimData | null {
  const resolved = resolvePackVersion(versionInput);
  if (!resolved) return null;

  const packed = protocolPack[resolved.packKey];
  if (!packed) return null;
  const file = packed.version as VersionFile;
  const versionObj = makeVersion(resolved.versionLabel, file.majorVersion);
  versionObj.version = file.version;
  versionObj.minecraftVersion = file.minecraftVersion;
  versionObj.majorVersion = file.majorVersion;

  const cacheKey = `${resolved.packKey}_${versionObj.dataVersion}`;
  const cached = cache.get(cacheKey);
  if (cached) return cached;

  const supportFeature = createSupportFeature(versionObj);
  const data: SlimData = {
    type: "pc",
    protocol: applyProtocolDataFixes(
      packed.protocol,
      versionObj.minecraftVersion ?? resolved.versionLabel,
    ),
    version: versionObj,
    supportFeature,
    isOlderThan: (other: string) => versionObj["<"](other),
    isNewerOrEqualTo: (other: string) => versionObj[">="](other),
    loginPacket: undefined,
  };

  cache.set(cacheKey, data);
  return data;
}

const minecraftDataExport = Object.assign(minecraftData, {
  versions: { pc: allVersions, bedrock: [] },
  versionsByMinecraftVersion,
  versionsByMajorVersion,
  postNettyVersionsByProtocolVersion,
  preNettyVersionsByProtocolVersion,
  supportedVersions: {
    pc: Object.keys(protocolPack),
    bedrock: [],
  },
  Version: function Version(_type: string, version: string, majorVersion?: string) {
    return makeVersion(version, majorVersion);
  },
});

export = minecraftDataExport;
