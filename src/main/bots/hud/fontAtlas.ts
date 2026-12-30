import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { glyphWidth, MINECRAFT_ATLAS_LAYOUT } from "@shared/minecraft";
import { PNG } from "pngjs";

const require = createRequire(import.meta.url);
const CELL_SIZE = 8;
const ATLAS_VERSION = "1.21.4";

export interface FontAtlasGlyph {
  /** Advance width in vanilla logical pixels, including the inter-glyph gap. */
  advance: number;
  /** 8x8 alpha coverage bitmap, row-major. */
  pixels: Uint8Array;
}

function resolveAtlasPath(): string | null {
  try {
    return require.resolve(
      `minecraft-assets/minecraft-assets/data/${ATLAS_VERSION}/font/ascii.png`,
    );
  } catch {
    return null;
  }
}

class MinecraftFontAtlas {
  private readonly glyphs = new Map<number, FontAtlasGlyph>();

  constructor(asciiPixels: Uint8Array, width: number, height: number) {
    for (let row = 0; row < MINECRAFT_ATLAS_LAYOUT.length; row += 1) {
      const tableRow = MINECRAFT_ATLAS_LAYOUT[row]!;
      for (let col = 0; col < tableRow.length; col += 1) {
        const hex = tableRow[col]!;
        if (hex === "0000") continue;
        const codePoint = Number.parseInt(hex, 16);
        if (!Number.isFinite(codePoint)) continue;
        const pixels = new Uint8Array(CELL_SIZE * CELL_SIZE);
        for (let py = 0; py < CELL_SIZE; py += 1) {
          for (let px = 0; px < CELL_SIZE; px += 1) {
            const sourceX = col * CELL_SIZE + px;
            const sourceY = row * CELL_SIZE + py;
            if (sourceX >= width || sourceY >= height) continue;
            const index = (sourceY * width + sourceX) * 4;
            // ascii.png is white glyphs on transparency; alpha carries coverage.
            const alpha = asciiPixels[index + 3] ?? 0;
            const luminance = asciiPixels[index] ?? 255;
            pixels[py * CELL_SIZE + px] = Math.round((alpha * luminance) / 255);
          }
        }
        this.glyphs.set(codePoint, {
          advance: glyphWidth(String.fromCodePoint(codePoint)),
          pixels,
        });
      }
    }
  }

  glyph(char: string): FontAtlasGlyph | null {
    const codePoint = char.codePointAt(0);
    if (codePoint === undefined) return null;
    return this.glyphs.get(codePoint) ?? null;
  }

  get size(): number {
    return this.glyphs.size;
  }
}

let cachedAtlas: MinecraftFontAtlas | null | undefined;

/** Load the vanilla 1.21.4 ascii.png glyph sheet once; null when unavailable. */
export function getMinecraftFontAtlas(): MinecraftFontAtlas | null {
  if (cachedAtlas !== undefined) return cachedAtlas;
  try {
    const path = resolveAtlasPath();
    if (!path) {
      cachedAtlas = null;
      return null;
    }
    const png = PNG.sync.read(readFileSync(path));
    cachedAtlas = new MinecraftFontAtlas(png.data, png.width, png.height);
  } catch {
    cachedAtlas = null;
  }
  return cachedAtlas;
}
