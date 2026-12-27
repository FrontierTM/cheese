/**
 * Generates the slim Java-only minecraft-data lookup used in production bundles.
 *
 * minecraft-data ships every Bedrock and Java asset (over 500 MB unpacked), but
 * the proxy only needs each Java version's protocol and version files plus the
 * common feature definitions. This script reads those files from the installed
 * minecraft-data package plus the vendored upstream branch snapshot in
 * vendor/minecraft-data, deduplicates identical file contents, and records them
 * as static imports so Bun bundles a few megabytes instead of the entire
 * dataset.
 *
 * Run with: bun run scripts/generate-protocol-pack.ts
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const generatedDir = resolve(projectRoot, "src", "main", "protocol", "generated");
const target = join(generatedDir, "protocolPack.ts");
const vendorRoot = resolve(projectRoot, "vendor", "minecraft-data");

const dataJsPath = require.resolve("minecraft-data/data.js");
const packageRoot = dirname(dataJsPath);
const packageVersion =
  (JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8")) as { version?: string })
    .version ?? "unknown";
const dataJs = readFileSync(dataJsPath, "utf8");

// 0.30c uses the pre-1.7 classic protocol layout (toServer/toClient instead of
// handshaking/status/login/play), which minecraft-protocol cannot encode.
const EXCLUDED_DATA_KEYS = new Set(["0.30c"]);

interface VersionBlock {
  protocolPath: string;
  versionPath: string;
}

interface VendorManifest {
  repository: string;
  common?: { branch?: string; commit?: string };
  versions: Array<{ version: string; branch: string; commit?: string }>;
}

function readPcVersionBlocks(source: string): Map<string, VersionBlock> {
  const pcStart = source.indexOf("  'pc': {");
  const bedrockStart = source.indexOf("  'bedrock': {");
  if (pcStart === -1 || bedrockStart === -1 || bedrockStart <= pcStart) {
    throw new Error("Could not locate the PC section of minecraft-data/data.js.");
  }

  const blocks = new Map<string, VersionBlock>();
  const lines = source.slice(pcStart, bedrockStart).split(/\r?\n/);
  let key: string | null = null;
  let body: string[] = [];

  for (const line of lines) {
    const start = /^ {4}'([^']+)': \{$/.exec(line);
    if (start?.[1]) {
      key = start[1];
      body = [];
      continue;
    }
    if (key && /^ {4}},?$/.test(line)) {
      const block = body.join("\n");
      const protocolPath = block.match(/get protocol \(\) \{ return require\("([^"]+)"\) }/)?.[1];
      const versionPath = block.match(/get version \(\) \{ return require\("([^"]+)"\) }/)?.[1];
      if (!protocolPath || !versionPath) {
        throw new Error(`Protocol or version entry missing from data.js block "${key}".`);
      }
      blocks.set(key, { protocolPath, versionPath });
      key = null;
      body = [];
      continue;
    }
    if (key) body.push(line);
  }

  return blocks;
}

function readManifest(): VendorManifest {
  const manifestPath = join(vendorRoot, "manifest.json");
  if (!existsSync(manifestPath)) {
    throw new Error(`Missing vendored minecraft-data manifest at ${manifestPath}.`);
  }
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as VendorManifest;
  if (!Array.isArray(manifest.versions)) {
    throw new Error("Vendored minecraft-data manifest has no versions array.");
  }
  return manifest;
}

function posixRelative(from: string, to: string): string {
  const rel = relative(from, to).split(sep).join("/");
  return rel.startsWith(".") ? rel : `./${rel}`;
}

const packageBlocks = readPcVersionBlocks(dataJs);
const manifest = readManifest();
const vendorVersions = new Map(manifest.versions.map((entry) => [entry.version, entry]));

interface SourceSpec {
  protocol: { absolutePath: string; specifier: string };
  version: { absolutePath: string; specifier: string };
}

function packageSource(packageRelativePath: string): { absolutePath: string; specifier: string } {
  return {
    absolutePath: resolve(packageRoot, packageRelativePath),
    specifier: `minecraft-data/${packageRelativePath.replace(/^\.\//, "")}`,
  };
}

function vendorSource(version: string, file: string): { absolutePath: string; specifier: string } {
  const absolutePath = join(vendorRoot, "data", "pc", version, file);
  if (!existsSync(absolutePath)) {
    throw new Error(`Missing vendored minecraft-data file ${absolutePath}.`);
  }
  return { absolutePath, specifier: posixRelative(generatedDir, absolutePath) };
}

const sources = new Map<string, SourceSpec>();
for (const key of packageBlocks.keys()) {
  if (EXCLUDED_DATA_KEYS.has(key)) continue;
  const block = packageBlocks.get(key);
  if (!block) continue;
  if (vendorVersions.has(key)) {
    sources.set(key, {
      protocol: vendorSource(key, "protocol.json"),
      version: vendorSource(key, "version.json"),
    });
  } else {
    sources.set(key, {
      protocol: packageSource(block.protocolPath),
      version: packageSource(block.versionPath),
    });
  }
}
for (const entry of manifest.versions) {
  const existing = packageBlocks.get(entry.version);
  if (existing) continue;
  sources.set(entry.version, {
    protocol: vendorSource(entry.version, "protocol.json"),
    version: vendorSource(entry.version, "version.json"),
  });
}

const imports = new Map<string, { identifier: string; specifier: string }>();
const usedIdentifiers = new Set<string>();

function identifierFor(hint: string): string {
  let identifier = hint.replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  if (!identifier || /^[0-9]/.test(identifier)) identifier = `data_${identifier}`;
  while (usedIdentifiers.has(identifier)) identifier = `${identifier}_x`;
  usedIdentifiers.add(identifier);
  return identifier;
}

function registerImport(
  absolutePath: string,
  specifier: string,
  hint: string,
): { identifier: string; reused: boolean } {
  if (!existsSync(absolutePath)) {
    throw new Error(`Missing minecraft-data source file ${absolutePath}.`);
  }
  const content = readFileSync(absolutePath);
  const hash = createHash("sha256").update(content).digest("hex");
  const existing = imports.get(hash);
  if (existing) return { identifier: existing.identifier, reused: true };
  const identifier = identifierFor(hint);
  imports.set(hash, { identifier, specifier });
  return { identifier, reused: false };
}

const entries: string[] = [];
for (const [version, source] of sources) {
  const protocol = registerImport(
    source.protocol.absolutePath,
    source.protocol.specifier,
    `protocol_${version}`,
  );
  const versionFile = registerImport(
    source.version.absolutePath,
    source.version.specifier,
    `version_${version}`,
  );
  entries.push(
    `  ${JSON.stringify(version)}: { protocol: ${protocol.identifier}, version: ${versionFile.identifier} },`,
  );
}

const commonFiles = ["protocolVersions.json", "features.json"] as const;
const commonSources = new Map<
  (typeof commonFiles)[number],
  { absolutePath: string; specifier: string }
>();
for (const file of commonFiles) {
  const absolutePath = join(vendorRoot, "data", "pc", "common", file);
  if (existsSync(absolutePath)) {
    commonSources.set(file, { absolutePath, specifier: posixRelative(generatedDir, absolutePath) });
  } else {
    commonSources.set(file, packageSource(`./minecraft-data/data/pc/common/${file}`));
  }
}

const protocolVersionsImport = registerImport(
  commonSources.get("protocolVersions.json")!.absolutePath,
  commonSources.get("protocolVersions.json")!.specifier,
  "pc_common_protocolVersions",
);
const featuresImport = registerImport(
  commonSources.get("features.json")!.absolutePath,
  commonSources.get("features.json")!.specifier,
  "pc_common_features",
);

const importLines = [...imports.values()].map(
  ({ identifier, specifier }) => `import ${identifier} from ${JSON.stringify(specifier)};`,
);

const branchSummary = manifest.versions
  .map((entry) => `${entry.version}@${entry.branch}`)
  .join(", ");
const commonSummary = manifest.common
  ? `${manifest.common.branch ?? "master"}@${manifest.common.commit ?? "unknown"}`
  : "installed package";

const output = [
  "// @ts-nocheck",
  "// Generated by scripts/generate-protocol-pack.ts. Do not edit by hand.",
  `// Sources: minecraft-data@${packageVersion} package, vendored upstream branches (${branchSummary}), common (${commonSummary}).`,
  ...importLines,
  "",
  "type ProtocolPackEntry = { protocol: unknown; version: unknown };",
  "type ProtocolPack = Record<string, ProtocolPackEntry>;",
  "export const protocolPack: ProtocolPack = {",
  ...entries,
  "};",
  "",
  `export const pcProtocolVersions = ${protocolVersionsImport.identifier};`,
  `export const pcFeatures = ${featuresImport.identifier};`,
  "",
].join("\n");

mkdirSync(generatedDir, { recursive: true });
writeFileSync(target, output, "utf8");
console.log(`Wrote ${sources.size} PC versions (${imports.size} unique files) to ${target}`);
