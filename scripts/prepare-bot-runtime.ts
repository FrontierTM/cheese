/**
 * Builds a small runtime node_modules folder for the externalized bot packages.
 *
 * Bundling Mineflayer's `minecraft-data` and `minecraft-assets` dependencies
 * adds hundreds of megabytes of bedrock JSON and unused asset versions to the
 * main-process bundle. Instead, those packages (plus pngjs) are externalized in
 * electrobun.config.ts and copied here in a flat Node layout, pruned to the
 * Java data and 1.21.4 assets the bot renderer actually uses. Electrobun copies
 * this folder to Resources/app/bun/node_modules.
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, relative, resolve, sep } from "node:path";

const FORMAT_VERSION = 3;
const ROOT_PACKAGES = [
  "mineflayer",
  "mineflayer-pathfinder",
  "mineflayer-headless-render",
  "minecraft-data",
  "minecraft-assets",
  "pngjs",
] as const;
const RENDER_ASSET_VERSION = "1.21.4";
// The 1.16.4 data set still ships the extracted GNU Unifont BMP pages used as
// the HUD's fallback glyph atlas for characters outside the three bitmap sheets.
const UNICODE_FONT_VERSION = "1.16.4";
const PROJECT_ROOT = resolve(import.meta.dirname, "..");
const NODE_MODULES = join(PROJECT_ROOT, "node_modules");
const RUNTIME_ROOT = join(PROJECT_ROOT, ".hutch", "bot-runtime");
const RUNTIME_NODE_MODULES = join(RUNTIME_ROOT, "node_modules");
const RUNTIME_MARKER = join(RUNTIME_ROOT, "runtime.json");

const SKIPPED_TOP_LEVEL = new Set([
  ".github",
  ".git",
  "test",
  "tests",
  "doc",
  "docs",
  "example",
  "examples",
]);

interface PackageNode {
  name: string;
  version: string;
  realDir: string;
  resolved: Map<string, string>;
}

function fail(message: string): never {
  console.error(`[bot-runtime] ${message}`);
  process.exit(1);
}

function nodeModulesRoot(packageDir: string): string {
  const marker = `${sep}node_modules${sep}`;
  const index = packageDir.lastIndexOf(marker);
  return index >= 0 ? packageDir.slice(0, index + marker.length - 1) : NODE_MODULES;
}

function resolveDependency(fromDir: string | null, name: string): string | null {
  const candidates = fromDir
    ? [join(nodeModulesRoot(fromDir), name), join(NODE_MODULES, name)]
    : [join(NODE_MODULES, name)];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return realpathSync(candidate);
  }
  return null;
}

function readPackageJson(realDir: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(realDir, "package.json"), "utf8")) as Record<string, unknown>;
}

const nodes = new Map<string, PackageNode>();

function collectPackage(name: string, fromDir: string | null): string | null {
  const realDir = resolveDependency(fromDir, name);
  if (!realDir) return null;
  if (nodes.has(realDir)) return realDir;
  const packageJson = readPackageJson(realDir);
  const node: PackageNode = {
    name: typeof packageJson.name === "string" ? packageJson.name : name,
    version: typeof packageJson.version === "string" ? packageJson.version : "0.0.0",
    realDir,
    resolved: new Map(),
  };
  nodes.set(realDir, node);
  const dependencies =
    packageJson.dependencies && typeof packageJson.dependencies === "object"
      ? Object.keys(packageJson.dependencies as Record<string, unknown>)
      : [];
  for (const dependency of dependencies) {
    const dependencyDir = collectPackage(dependency, realDir);
    if (dependencyDir) node.resolved.set(dependency, dependencyDir);
  }
  return realDir;
}

function chooseTopLevelVersions(): Map<string, string> {
  const counts = new Map<string, Map<string, number>>();
  const add = (name: string, version: string, amount: number) => {
    const versions = counts.get(name) ?? new Map<string, number>();
    versions.set(version, (versions.get(version) ?? 0) + amount);
    counts.set(name, versions);
  };
  for (const rootName of ROOT_PACKAGES) {
    const realDir = resolveDependency(null, rootName);
    if (!realDir) fail(`Missing ${rootName}. Run pnpm install first.`);
    const pkg = readPackageJson(realDir);
    add(rootName, String(pkg.version ?? "0.0.0"), 1000);
  }
  for (const node of nodes.values()) {
    if (!(ROOT_PACKAGES as readonly string[]).includes(node.name)) add(node.name, node.version, 1);
    for (const [dependency, realDir] of node.resolved) {
      const dependencyNode = nodes.get(realDir);
      if (dependencyNode) add(dependency, dependencyNode.version, 1);
    }
  }
  const top = new Map<string, string>();
  for (const [name, versions] of counts) {
    const winner = [...versions.entries()].sort((left, right) => {
      if (right[1] !== left[1]) return right[1] - left[1];
      return right[0].localeCompare(left[0], undefined, { numeric: true });
    })[0];
    if (winner) top.set(name, winner[0]);
  }
  return top;
}

function shouldCopy(realDir: string, source: string, packageName: string): boolean {
  const rel = relative(realDir, source);
  if (!rel) return true;
  const segments = rel.split(sep);
  if (segments.includes("node_modules")) return false;
  if (segments.length === 1 && SKIPPED_TOP_LEVEL.has(segments[0]!)) return false;
  if (packageName !== "minecraft-data") return true;

  // Mineflayer only uses Java data. Keep bedrock/common metadata because
  // minecraft-data's index and supportFeature helper require it at startup.
  const posix = segments.join("/");
  const dataPath = "minecraft-data/data";
  if (posix === dataPath) return true;
  if (!posix.startsWith(`${dataPath}/`)) return true;
  return (
    posix === `${dataPath}/pc` ||
    posix.startsWith(`${dataPath}/pc/`) ||
    posix === `${dataPath}/bedrock` ||
    posix === `${dataPath}/bedrock/common` ||
    posix.startsWith(`${dataPath}/bedrock/common/`)
  );
}

function copyPackage(node: PackageNode, targetDir: string): void {
  mkdirSync(targetDir, { recursive: true });
  if (node.name === "minecraft-assets") {
    cpSync(join(node.realDir, "package.json"), join(targetDir, "package.json"));
    if (existsSync(join(node.realDir, "LICENSE"))) {
      cpSync(join(node.realDir, "LICENSE"), join(targetDir, "LICENSE"));
    }
    cpSync(join(node.realDir, "lib"), join(targetDir, "lib"), {
      recursive: true,
      dereference: true,
    });
    const dataRoot = join(node.realDir, "minecraft-assets", "data", RENDER_ASSET_VERSION);
    if (existsSync(dataRoot)) {
      cpSync(dataRoot, join(targetDir, "minecraft-assets", "data", RENDER_ASSET_VERSION), {
        recursive: true,
        dereference: true,
      });
    }
    const unicodeFontRoot = join(
      node.realDir,
      "minecraft-assets",
      "data",
      UNICODE_FONT_VERSION,
      "font",
    );
    if (existsSync(unicodeFontRoot)) {
      cpSync(
        unicodeFontRoot,
        join(targetDir, "minecraft-assets", "data", UNICODE_FONT_VERSION, "font"),
        {
          recursive: true,
          dereference: true,
          filter: (source) =>
            statSync(source).isDirectory() || /[/\\]unicode_page_[0-9a-f]{2}\.png$/.test(source),
        },
      );
    }
    writePrunedAssetsIndex(targetDir);
    return;
  }
  cpSync(node.realDir, targetDir, {
    recursive: true,
    dereference: true,
    filter: (source) => shouldCopy(node.realDir, source, node.name),
  });
}

function writePrunedAssetsIndex(targetDir: string): void {
  const index = `// Generated by scripts/prepare-bot-runtime.ts: only the ${RENDER_ASSET_VERSION} asset set is shipped.
const mcDataToNode = require("./lib/loader");
const VERSION = "${RENDER_ASSET_VERSION}";
let cached = null;
function load() {
  if (cached) return cached;
  const base = "./minecraft-assets/data/" + VERSION + "/";
  cached = mcDataToNode({
    blocksTextures: require(base + "blocks_textures.json"),
    itemsTextures: require(base + "items_textures.json"),
    textureContent: require(base + "texture_content.json"),
    blocksStates: require(base + "blocks_states.json"),
    blocksModels: require(base + "blocks_models.json"),
  }, VERSION);
  return cached;
}
module.exports = function () { return load(); };
`;
  writeFileSync(join(targetDir, "index.js"), index);
}

function directorySize(path: string): number {
  let total = 0;
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const child = join(path, entry.name);
    if (entry.isDirectory()) total += directorySize(child);
    else if (entry.isFile()) total += statSync(child).size;
  }
  return total;
}

for (const rootName of ROOT_PACKAGES) collectPackage(rootName, null);
const topVersions = chooseTopLevelVersions();
const topNodes = new Map<string, PackageNode>();
for (const node of nodes.values()) {
  if (topVersions.get(node.name) === node.version && !topNodes.has(node.name)) {
    topNodes.set(node.name, node);
  }
}

function installNode(node: PackageNode, targetDir: string, depth = 0): void {
  if (depth > 12) fail(`Dependency nesting is too deep at ${node.name}.`);
  copyPackage(node, targetDir);
  for (const [dependency, realDir] of node.resolved) {
    const dependencyNode = nodes.get(realDir);
    if (!dependencyNode) continue;
    if (topVersions.get(dependency) === dependencyNode.version) continue;
    installNode(dependencyNode, join(targetDir, "node_modules", dependency), depth + 1);
  }
}

const marker = {
  format: FORMAT_VERSION,
  renderAssetVersion: RENDER_ASSET_VERSION,
  unicodeFontVersion: UNICODE_FONT_VERSION,
  roots: Object.fromEntries(
    ROOT_PACKAGES.map((name) => [name, topNodes.get(name)?.version ?? "missing"]),
  ),
};
const existingMarker = existsSync(RUNTIME_MARKER)
  ? (JSON.parse(readFileSync(RUNTIME_MARKER, "utf8")) as typeof marker)
  : null;
const ready =
  existingMarker?.format === marker.format &&
  existingMarker?.renderAssetVersion === marker.renderAssetVersion &&
  existingMarker?.unicodeFontVersion === marker.unicodeFontVersion &&
  JSON.stringify(existingMarker?.roots) === JSON.stringify(marker.roots) &&
  existsSync(join(RUNTIME_NODE_MODULES, "mineflayer", "package.json")) &&
  existsSync(join(RUNTIME_NODE_MODULES, "minecraft-data", "index.js")) &&
  existsSync(join(RUNTIME_NODE_MODULES, "minecraft-assets", "index.js"));

if (ready) {
  console.log("[bot-runtime] Runtime dependencies are up to date.");
  process.exit(0);
}

rmSync(RUNTIME_NODE_MODULES, { recursive: true, force: true });
mkdirSync(RUNTIME_NODE_MODULES, { recursive: true });
for (const [name, node] of topNodes) {
  installNode(node, join(RUNTIME_NODE_MODULES, name));
}
writeFileSync(RUNTIME_MARKER, `${JSON.stringify(marker, null, 2)}\n`);

const megabytes = (directorySize(RUNTIME_NODE_MODULES) / 1024 / 1024).toFixed(1);
console.log(
  `[bot-runtime] Prepared ${nodes.size} packages (${topNodes.size} top-level) in ${relative(PROJECT_ROOT, RUNTIME_NODE_MODULES)} (${megabytes} MB).`,
);
