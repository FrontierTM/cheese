import type { PacketEntityInfo } from "@shared/contracts/models";
import { advertisedByteLength, bytesFromUnknown } from "./binary";
import { field, finiteNumber, recordOf, type UnknownRecord } from "./fields";
import { MAP_PARCHMENT_RGB, MAP_SIZE, mapColorRgba } from "./mapPalette";
import type { MapIconRender, MapRenderScene } from "./packetScene";
import { parseTextComponent, runsToPlainText } from "./text";

const MAP_ICON_TYPES: readonly string[] = [
  "player",
  "frame",
  "red_marker",
  "blue_marker",
  "target_x",
  "target_point",
  "player_off_map",
  "player_off_limits",
  "mansion",
  "monument",
  "banner_white",
  "banner_orange",
  "banner_magenta",
  "banner_light_blue",
  "banner_yellow",
  "banner_lime",
  "banner_pink",
  "banner_gray",
  "banner_light_gray",
  "banner_cyan",
  "banner_purple",
  "banner_blue",
  "banner_brown",
  "banner_green",
  "banner_red",
  "banner_black",
  "red_x",
  "trial_chambers",
  "white_banner",
  "orange_banner",
  "magenta_banner",
  "light_blue_banner",
  "yellow_banner",
  "lime_banner",
  "pink_banner",
  "gray_banner",
  "light_gray_banner",
  "cyan_banner",
  "purple_banner",
  "blue_banner",
  "brown_banner",
  "green_banner",
  "red_banner",
  "black_banner",
];

function iconTypeName(value: unknown): string {
  if (typeof value === "string") return value.replace(/^minecraft:/, "").toLowerCase();
  const numeric = finiteNumber(value);
  if (numeric === null) return "marker";
  return MAP_ICON_TYPES[Math.trunc(numeric)] ?? `marker_${Math.trunc(numeric)}`;
}

function normalizeIconCoordinate(value: unknown): number {
  const numeric = finiteNumber(value);
  if (numeric === null) return 64;
  const rounded = Math.trunc(numeric);
  // Map decoration coordinates are stored as signed bytes but drawn in a
  // 128×128 pixel grid; wrap negative values into that range.
  return ((rounded % MAP_SIZE) + MAP_SIZE) % MAP_SIZE;
}

function parseMapIcons(record: UnknownRecord): MapIconRender[] {
  const rawIcons = field(record, "icons", "decorations");
  if (!Array.isArray(rawIcons)) return [];
  const icons: MapIconRender[] = [];
  for (const rawIcon of rawIcons.slice(0, 128)) {
    const icon = recordOf(rawIcon);
    if (!icon) continue;
    let type: string;
    let direction: number;
    const directionAndType = finiteNumber(field(icon, "directionAndType"));
    if (directionAndType !== null) {
      type = iconTypeName((directionAndType >> 4) & 0x0f);
      direction = directionAndType & 0x0f;
    } else {
      type = iconTypeName(field(icon, "type", "iconType"));
      direction = Math.trunc(finiteNumber(field(icon, "direction", "rotation")) ?? 0) & 0x0f;
    }
    const x = normalizeIconCoordinate(field(icon, "x"));
    const z = normalizeIconCoordinate(field(icon, "z", "y"));
    const displayRaw = field(icon, "displayName", "name", "label");
    let label: string | undefined;
    if (displayRaw !== undefined && displayRaw !== null) {
      label = runsToPlainText(parseTextComponent(displayRaw)).trim() || undefined;
    }
    icons.push({
      type,
      x,
      y: z,
      rotation: direction * 22.5,
      ...(label ? { label } : {}),
    });
  }
  return icons;
}

function fillPixel(
  pixels: Uint8Array,
  x: number,
  y: number,
  red: number,
  green: number,
  blue: number,
  alpha: number,
): void {
  if (x < 0 || y < 0 || x >= MAP_SIZE || y >= MAP_SIZE) return;
  const index = (y * MAP_SIZE + x) * 4;
  pixels[index] = red;
  pixels[index + 1] = green;
  pixels[index + 2] = blue;
  pixels[index + 3] = alpha;
}

function paintMapPixels(
  pixels: Uint8Array,
  data: Uint8Array,
  columns: number,
  rows: number,
  offsetX: number,
  offsetY: number,
): number {
  const maxColumns = Math.min(columns, MAP_SIZE - offsetX);
  const maxRows = Math.min(rows, MAP_SIZE - offsetY);
  let painted = 0;
  for (let row = 0; row < maxRows; row += 1) {
    for (let column = 0; column < maxColumns; column += 1) {
      const colorIndex = data[row * columns + column];
      if (colorIndex === undefined) continue;
      const rgba = mapColorRgba(colorIndex);
      if (!rgba) continue;
      fillPixel(pixels, offsetX + column, offsetY + row, rgba[0], rgba[1], rgba[2], rgba[3]);
      painted += 1;
    }
  }
  return painted;
}

export interface MapPacketSceneInput {
  record: UnknownRecord;
  raw?: Uint8Array;
  entities?: PacketEntityInfo;
}

/** Build a map item texture preview from decoded fields and optional raw bytes. */
export function buildMapScene(input: MapPacketSceneInput): MapRenderScene | null {
  const { record, raw } = input;
  const mapIdRaw = finiteNumber(field(record, "itemDamage", "mapId", "map_id", "id"));
  const mapId = mapIdRaw === null ? null : Math.trunc(mapIdRaw);
  const scale = Math.max(0, Math.min(4, Math.trunc(finiteNumber(field(record, "scale")) ?? 0)));
  const locked = field(record, "locked") === true;
  const trackingRaw = field(record, "trackingPosition", "tracking");
  const tracking = trackingRaw === true;

  const columnsRaw = finiteNumber(field(record, "columns", "width"));
  const rowsRaw = finiteNumber(field(record, "rows", "height"));
  let columns = columnsRaw === null ? 0 : Math.max(0, Math.min(MAP_SIZE, Math.trunc(columnsRaw)));
  let rows = rowsRaw === null ? 0 : Math.max(0, Math.min(MAP_SIZE, Math.trunc(rowsRaw)));
  const offsetXRaw = finiteNumber(field(record, "x", "offsetX"));
  const offsetYRaw = finiteNumber(field(record, "y", "offsetY"));
  const offsetX = Math.max(0, Math.min(MAP_SIZE - 1, Math.trunc(offsetXRaw ?? 0)));
  const offsetY = Math.max(0, Math.min(MAP_SIZE - 1, Math.trunc(offsetYRaw ?? 0)));

  const icons = parseMapIcons(record);
  const pixels = new Uint8Array(MAP_SIZE * MAP_SIZE * 4);

  let pixelData: Uint8Array | null = null;
  const decodedDataRaw = field(record, "data", "colors", "pixels");
  const decodedData = bytesFromUnknown(decodedDataRaw);
  const advertisedLength = advertisedByteLength(decodedDataRaw);

  if (columns === 0 && rows === 0) {
    // Modern 1.14+ full-map updates still send columns=128 rows=128; a zero
    // columns field means a metadata/icon-only update. Older captures sometimes
    // omit columns while carrying a complete 16384-byte pixel buffer.
    if (decodedData && decodedData.length >= MAP_SIZE * MAP_SIZE) {
      columns = MAP_SIZE;
      rows = MAP_SIZE;
    } else if (raw && raw.length >= MAP_SIZE * MAP_SIZE) {
      columns = MAP_SIZE;
      rows = MAP_SIZE;
    }
  }

  const expectedLength = columns * rows;
  if (expectedLength > 0) {
    if (raw && raw.length >= expectedLength) {
      // The pixel buffer is the final field of the map packet in every version.
      pixelData = raw.subarray(raw.length - expectedLength);
    } else if (raw) {
      const varintBytes = raw.length >= expectedLength ? expectedLength : 0;
      pixelData = varintBytes > 0 ? raw.subarray(raw.length - varintBytes) : null;
    }
    if (!pixelData && decodedData && decodedData.length > 0) {
      pixelData = decodedData;
    }
    if (pixelData && pixelData.length < expectedLength && decodedData) {
      // Prefer whichever source offers more bytes (the sanitized JSON preview
      // only keeps the first 256 bytes, while raw payloads are complete).
      const rawTail =
        raw && raw.length >= expectedLength ? raw.subarray(raw.length - expectedLength) : null;
      if (rawTail) pixelData = rawTail;
    }
  }

  let painted = 0;
  let dataAvailable = false;
  if (columns > 0 && rows > 0 && pixelData && pixelData.length > 0) {
    dataAvailable = true;
    painted = paintMapPixels(pixels, pixelData, columns, rows, offsetX, offsetY);
  }

  const fullMap = columns >= MAP_SIZE && rows >= MAP_SIZE && offsetX === 0 && offsetY === 0;
  const partial = columns > 0 && rows > 0 && !fullMap;
  const lengthIncomplete =
    columns > 0 &&
    rows > 0 &&
    !raw &&
    advertisedLength !== null &&
    decodedData !== null &&
    decodedData.length < advertisedLength;

  const parts: string[] = [];
  parts.push(`scale ${scale}`);
  parts.push(locked ? "locked" : "unlocked");
  if (tracking) parts.push("tracking position");
  if (columns > 0 && rows > 0) {
    parts.push(
      fullMap ? "128×128 pixels" : `${columns}×${rows} pixel update at ${offsetX}, ${offsetY}`,
    );
  } else {
    parts.push("no pixel data");
  }
  if (icons.length > 0) parts.push(`${icons.length} marker${icons.length === 1 ? "" : "s"}`);

  let note = `${parts.join(" · ")}.`;
  if (lengthIncomplete) {
    note +=
      " Decoded JSON only previews the first bytes; open the packet again to load full raw bytes.";
  } else if (!dataAvailable && columns === 0) {
    note += " This update only changes markers or metadata.";
  } else if (painted === 0 && dataAvailable) {
    note += " The update contains only transparent or empty pixels.";
  }

  return {
    kind: "map",
    label: mapId === null ? "Map item" : `Map #${mapId}`,
    note,
    mapId,
    scale,
    locked,
    tracking,
    width: MAP_SIZE,
    height: MAP_SIZE,
    pixels,
    icons,
    columns,
    rows,
    offsetX,
    offsetY,
    partial,
    hasPixelData: dataAvailable,
    paintedPixels: painted,
    parchmentColor: MAP_PARCHMENT_RGB,
  };
}
