import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  DEFAULT_VERSION,
  getProtocolVersion,
  getVersionCatalog,
  isSupportedVersion,
  offlineUuid,
  packetIdFromBuffer,
  readVarInt,
  resolveHandshakeVersion,
  SUPPORTED_VERSIONS,
} from "@/main/protocol/catalog";

describe("protocol catalog", () => {
  test("reads all Java versions from the slim minecraft-data runtime", () => {
    const catalog = getVersionCatalog();
    expect(catalog.versions.length).toBeGreaterThanOrEqual(77);
    expect(catalog.versions).toContain("1.7");
    expect(catalog.versions).toContain("1.8");
    expect(catalog.versions).toContain("1.8.8");
    expect(catalog.versions).toContain("15w40b");
    expect(catalog.versions).toContain("1.10-pre1");
    expect(catalog.versions).toContain("1.20.4");
    expect(catalog.versions).toContain("1.21.10");
    expect(catalog.versions).toContain("26.1");
    expect(catalog.versions).toContain("26.1.1");
    expect(catalog.versions).toContain("26.1.2");
    expect(catalog.versions).toContain("26.2");
    expect(catalog.versions).toContain("26.3");
    expect(catalog.versions).toContain("26.4");
    expect(catalog.versions).toContain("26.4.1");
    expect(catalog.defaultVersion).toBe(DEFAULT_VERSION);
    expect(isSupportedVersion("1.8.8")).toBe(true);
    expect(isSupportedVersion("1.10-pre1")).toBe(true);
    expect(isSupportedVersion("26.4.1")).toBe(true);
    expect(isSupportedVersion("1.6.4")).toBe(false);
  });

  test("reads protocol numbers for upstream branch versions", () => {
    expect(getProtocolVersion("1.21.10")).toBe(773);
    expect(getProtocolVersion("26.1.1")).toBe(775);
    expect(getProtocolVersion("26.1.2")).toBe(775);
    expect(getProtocolVersion("26.2")).toBe(776);
    expect(getProtocolVersion("26.3")).toBe(777);
    expect(getProtocolVersion("26.4")).toBe(778);
    expect(getProtocolVersion("26.4.1")).toBe(779);
  });

  test("resolves every supported version against its own protocol number", () => {
    for (const version of SUPPORTED_VERSIONS) {
      const protocol = getProtocolVersion(version);
      const resolution = resolveHandshakeVersion(protocol, version);
      expect(resolution.matchesSelected).toBe(true);
      expect(resolution.resolvedVersion).toBe(version);
    }
  });

  test("rejects mismatched and unknown protocol numbers", () => {
    expect(resolveHandshakeVersion(763, "1.20.4").matchesSelected).toBe(false);
    expect(resolveHandshakeVersion(763, "1.20.2").resolvedVersion).toBe("1.20.1");
    const unknown = resolveHandshakeVersion(9999, "1.20.4");
    expect(unknown.matchesSelected).toBe(false);
    expect(unknown.resolvedVersion).toBeNull();
  });

  test("derives the Java offline UUID", () => {
    // Same algorithm as Java's UUID.nameUUIDFromBytes("OfflinePlayer:" + name).
    const digest = createHash("md5").update("OfflinePlayer:Notch", "utf8").digest();
    digest[6] = ((digest[6] ?? 0) & 0x0f) | 0x30;
    digest[8] = ((digest[8] ?? 0) & 0x3f) | 0x80;
    const hex = digest.toString("hex");
    const expected = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    expect(offlineUuid("Notch")).toBe(expected);
    expect(offlineUuid("Notch")).toBe("b50ad385-829d-3141-a216-7e7d7539ba7f");
  });

  test("reads packet IDs from VarInt prefixes", () => {
    expect(readVarInt(Buffer.from([0x21]))).toEqual({ value: 0x21, size: 1 });
    expect(packetIdFromBuffer(Buffer.from([0xac, 0x02]))).toBe(300);
    expect(() => readVarInt(Buffer.from([0x80]))).toThrow("Incomplete VarInt");
    expect(() => readVarInt(Buffer.from([0xff, 0xff, 0xff, 0xff, 0xff, 0x01]))).toThrow(
      "too large",
    );
  });
});
