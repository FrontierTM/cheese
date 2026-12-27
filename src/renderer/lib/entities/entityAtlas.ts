import { canonicalEntityType } from "@shared/entities/entityMeta";
import atlasJson from "@/renderer/assets/entities/entity-icons-16.json";
import atlasUrl from "@/renderer/assets/entities/entity-icons-16.png";

interface AtlasItem {
  entity: string;
  variant?: string;
  special?: string;
}

interface AtlasSheet {
  width: number;
  height: number;
  columns: number;
  rows: number;
  [row: string]: unknown;
}

const ENTITY_ATLAS_URL = atlasUrl;

export interface EntityAtlasCell {
  row: number;
  column: number;
}

export interface EntityAtlas {
  url: string;
  columns: number;
  rows: number;
  /** Canonical entity type -> first/plain sprite cell in the atlas. */
  cells: ReadonlyMap<string, EntityAtlasCell>;
}

function buildAtlas(): EntityAtlas {
  const sheet = (atlasJson as { entities: AtlasSheet }).entities;
  const columns = Math.max(0, Math.trunc(sheet.columns));
  const rows = Math.max(0, Math.trunc(sheet.rows));
  const cells = new Map<string, EntityAtlasCell>();
  const plainCells = new Set<string>();

  for (let row = 0; row < rows; row += 1) {
    const rowItems = sheet[`row_${row + 1}`];
    if (!Array.isArray(rowItems)) continue;
    rowItems.forEach((rawItem, column) => {
      if (!rawItem || typeof rawItem !== "object") return;
      const item = rawItem as AtlasItem;
      if (typeof item.entity !== "string") return;
      const type = canonicalEntityType(item.entity);
      if (!type || column >= columns) return;
      const plain = !item.variant && !item.special;
      if (cells.has(type) && (!plain || plainCells.has(type))) return;
      cells.set(type, { row, column });
      if (plain) plainCells.add(type);
    });
  }

  return { url: ENTITY_ATLAS_URL, columns, rows, cells };
}

export const ENTITY_ATLAS: EntityAtlas = buildAtlas();

/** Sprite cell for a canonical entity type, or null when the atlas lacks it. */
export function entityAtlasCell(type: string): EntityAtlasCell | null {
  return ENTITY_ATLAS.cells.get(canonicalEntityType(type)) ?? null;
}
