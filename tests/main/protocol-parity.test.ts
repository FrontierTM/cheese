import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import realMinecraftData from "minecraft-data";
import realProtocol from "minecraft-protocol";
import { minecraftData as slimMinecraftData } from "@/main/protocol/generated/nmpSlim.js";
import { applyProtocolDataFixes } from "@/main/protocol/protocolFixes";

const require = createRequire(import.meta.url);
const vendorRoot = resolve(import.meta.dirname, "..", "..", "vendor", "minecraft-data");
const featureNames = (
  JSON.parse(
    readFileSync(
      require.resolve("minecraft-data/minecraft-data/data/pc/common/features.json"),
      "utf8",
    ),
  ) as Array<{ name: string }>
).map((feature) => feature.name);

interface VendorManifest {
  versions: Array<{ version: string; branch: string }>;
}

const manifest = JSON.parse(
  readFileSync(join(vendorRoot, "manifest.json"), "utf8"),
) as VendorManifest;
const branchVersions = new Set(manifest.versions.map((entry) => entry.version));

function hashProtocol(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function expectedSlimProtocolHash(protocol: unknown, version: string): string {
  const types = (protocol as { types?: Record<string, unknown> })?.types;
  if (!types?.packet_common_custom_click_action) return hashProtocol(protocol);
  return hashProtocol(applyProtocolDataFixes(structuredClone(protocol), version));
}

describe("slim protocol runtime parity", () => {
  test("matches the full minecraft-data package for every packaged PC version", () => {
    expect(featureNames.length).toBeGreaterThan(50);

    const realVersions = new Set<string>([
      ...(realMinecraftData.supportedVersions.pc as string[]),
      ...(realProtocol.supportedVersions as string[]),
    ]);
    // Classic 0.30c has a pre-1.7 protocol layout and is not supported by minecraft-protocol.
    realVersions.delete("0.30c");
    // Branch versions intentionally replace the installed package's stale aliases/snapshots.
    for (const version of branchVersions) realVersions.delete(version);
    expect(realVersions.size).toBeGreaterThan(70);

    for (const version of realVersions) {
      const real = realMinecraftData(version);
      const slim = slimMinecraftData(version);
      expect(real).not.toBeNull();
      expect(slim).not.toBeNull();
      if (!real || !slim) continue;

      expect(slim.version.version).toBe(real.version.version);
      expect(slim.version.minecraftVersion).toBe(real.version.minecraftVersion);
      expect(slim.version.majorVersion).toBe(real.version.majorVersion);
      expect(slim.version.dataVersion).toBe(real.version.dataVersion);
      expect(hashProtocol(slim.protocol)).toBe(
        expectedSlimProtocolHash(real.protocol, real.version.minecraftVersion ?? version),
      );

      for (const feature of featureNames) {
        const realSupport = real.supportFeature as (name: string) => unknown;
        const slimSupport = slim.supportFeature as (name: string) => unknown;
        expect({ version, feature, value: slimSupport(feature) }).toEqual({
          version,
          feature,
          value: realSupport(feature) || false,
        });
      }
    }
  });

  test("serves every vendored upstream branch version", () => {
    for (const entry of manifest.versions) {
      const branchDir = join(vendorRoot, "data", "pc", entry.version);
      const branchVersion = JSON.parse(readFileSync(join(branchDir, "version.json"), "utf8"));
      const branchProtocol = JSON.parse(readFileSync(join(branchDir, "protocol.json"), "utf8"));
      const slim = slimMinecraftData(entry.version);
      expect(slim).not.toBeNull();
      if (!slim) continue;

      expect(slim.version.version).toBe(branchVersion.version);
      expect(slim.version.minecraftVersion).toBe(branchVersion.minecraftVersion);
      expect(slim.version.majorVersion).toBe(branchVersion.majorVersion);
      expect(hashProtocol(slim.protocol)).toBe(
        hashProtocol(applyProtocolDataFixes(branchProtocol, entry.version)),
      );
    }

    expect([...(slimMinecraftData.supportedVersions.pc as string[])]).toEqual(
      expect.arrayContaining([
        "1.7",
        "1.8",
        "15w40b",
        "1.10-pre1",
        "1.21.10",
        "26.1.1",
        "26.1.2",
        "26.2",
        "26.3",
        "26.4",
        "26.4.1",
      ]),
    );
    expect(slimMinecraftData.supportedVersions.pc as string[]).not.toContain("0.30c");
  });

  test("slim protocol pack imports only protocol, version, and common tables", () => {
    const generatedDir = resolve(
      import.meta.dirname,
      "..",
      "..",
      "src",
      "main",
      "protocol",
      "generated",
    );
    const source = readFileSync(join(generatedDir, "protocolPack.ts"), "utf8");
    const specifiers = [...source.matchAll(/^import .+ from "([^"]+)";$/gm)].map(
      (match) => match[1],
    );
    expect(specifiers.length).toBeGreaterThan(100);
    for (const specifier of specifiers) {
      expect(specifier).toMatch(
        /(?:\/protocol\.json|\/version\.json|\/common\/(?:protocolVersions|features)\.json)$/,
      );
    }
    const bundle = readFileSync(join(generatedDir, "nmpSlim.js"), "utf8");
    expect(bundle.includes('require("minecraft-data")')).toBe(false);
    expect(bundle.includes("blocks.json")).toBe(false);
    expect(bundle.includes("items.json")).toBe(false);
  });

  test("exposes the protocol version indexes used for handshake resolution", () => {
    type ProtocolIndex = Record<number, Array<{ minecraftVersion: string }>>;
    const realIndex = realMinecraftData.postNettyVersionsByProtocolVersion
      .pc as unknown as ProtocolIndex;
    const slimIndex = slimMinecraftData.postNettyVersionsByProtocolVersion
      .pc as unknown as ProtocolIndex;
    for (const protocol of [47, 763, 765, 772, 775]) {
      expect(slimIndex[protocol]?.map((entry) => entry.minecraftVersion)).toEqual(
        realIndex[protocol]?.map((entry) => entry.minecraftVersion),
      );
    }
    for (const [protocol, version] of [
      [773, "1.21.10"],
      [776, "26.2"],
      [777, "26.3"],
      [778, "26.4"],
      [779, "26.4.1"],
    ] as const) {
      expect(slimIndex[protocol]?.map((entry) => entry.minecraftVersion)).toContain(version);
    }
  });
});
