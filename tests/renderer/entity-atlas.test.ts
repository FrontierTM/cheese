import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { canonicalEntityType } from "@shared/entities/entityMeta";
import { entityRegistryPack } from "@/main/protocol/generated/entityRegistry";

interface AtlasSheet {
  width: number;
  height: number;
  columns: number;
  rows: number;
  [row: string]: unknown;
}

function readAtlasEntries(): { sheet: AtlasSheet; entities: string[] } {
  const raw = JSON.parse(
    readFileSync(resolve("src/renderer/assets/entities/entity-icons-16.json"), "utf8"),
  ) as { entities: AtlasSheet };
  const sheet = raw.entities;
  const entities: string[] = [];
  for (let row = 1; row <= sheet.rows; row += 1) {
    const items = sheet[`row_${row}`];
    if (!Array.isArray(items)) continue;
    for (const item of items) {
      if (item && typeof item === "object" && typeof item.entity === "string") {
        entities.push(item.entity);
      }
    }
  }
  return { sheet, entities };
}

describe("entity icon atlas", () => {
  test("covers every entity type in every supported version registry", () => {
    const { entities } = readAtlasEntries();
    const covered = new Set(entities.map((entity) => canonicalEntityType(entity)));
    const registryTypes = new Set<string>();
    for (const registry of Object.values(entityRegistryPack)) {
      for (const name of Object.values(registry)) {
        const canonical = canonicalEntityType(name);
        if (canonical) registryTypes.add(canonical);
      }
    }
    const missing = [...registryTypes].filter((type) => !covered.has(type));
    expect(missing).toEqual([]);
    expect(registryTypes.size).toBeGreaterThan(150);
  });

  test("stores one deduplicated 16px sprite per entity with valid grid dimensions", () => {
    const { sheet, entities } = readAtlasEntries();
    expect(sheet.width).toBe(sheet.columns * 16);
    expect(sheet.height).toBe(sheet.rows * 16);
    expect(entities.length).toBeGreaterThan(0);
    expect(entities.length).toBeLessThanOrEqual(sheet.columns * sheet.rows);
    const canonical = entities.map((entity) => canonicalEntityType(entity));
    expect(new Set(canonical).size).toBe(canonical.length);
    // No unused/duplicate variant cells in the runtime atlas.
    expect(canonical).toContain("item_display");
    expect(canonical).toContain("block_display");
    expect(canonical).toContain("text_display");
    expect(canonical).toContain("player");
  });
});
