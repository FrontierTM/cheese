import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import {
  MINECRAFT_BITMAP_FONT_PROVIDERS,
  type MinecraftBitmapFontProvider,
} from "@shared/minecraft";
import { PNG } from "pngjs";

const require = createRequire(import.meta.url);
const ATLAS_VERSION = "1.21.4";
const UNICODE_ATLAS_VERSION = "1.16.4";

export interface FontAtlasGlyph {
  /** Advance width in vanilla logical pixels, including the inter-glyph gap. */
  advance: number;
  /** Glyph cell width in logical pixels. */
  width: number;
  /** Glyph cell height in logical pixels. */
  height: number;
  /** Distance from the glyph cell top to the text baseline, in logical pixels. */
  ascent: number;
  /** Cell alpha coverage bitmap, row-major. */
  pixels: Uint8Array;
}

function resolveFontAsset(version: string, file: string): string | null {
  try {
    return require.resolve(`minecraft-assets/minecraft-assets/data/${version}/font/${file}`);
  } catch {
    return null;
  }
}

function readFontPng(version: string, file: string): PNG | null {
  const path = resolveFontAsset(version, file);
  if (!path) return null;
  try {
    return PNG.sync.read(readFileSync(path));
  } catch {
    return null;
  }
}

function alphaCoverage(png: PNG, sourceX: number, sourceY: number): number {
  if (sourceX < 0 || sourceY < 0 || sourceX >= png.width || sourceY >= png.height) return 0;
  const index = (sourceY * png.width + sourceX) * 4;
  if ((png.data[index + 3] ?? 0) === 0) return 0;
  // ascii/font sheets are white glyphs on transparency; alpha carries coverage.
  const alpha = png.data[index + 3] ?? 0;
  const luminance = png.data[index] ?? 255;
  return Math.round((alpha * luminance) / 255);
}

function extractBitmapGlyph(
  png: PNG,
  provider: MinecraftBitmapFontProvider,
  row: number,
  col: number,
  advance: number,
): FontAtlasGlyph {
  const pixels = new Uint8Array(provider.cellWidth * provider.cellHeight);
  for (let py = 0; py < provider.cellHeight; py += 1) {
    for (let px = 0; px < provider.cellWidth; px += 1) {
      pixels[py * provider.cellWidth + px] = alphaCoverage(
        png,
        col * provider.cellWidth + px,
        row * provider.cellHeight + py,
      );
    }
  }
  return {
    advance,
    width: provider.cellWidth,
    height: provider.cellHeight,
    ascent: provider.ascent,
    pixels,
  };
}

/** Legacy Unifont pages are 16x16 glyphs rendered at half scale by Minecraft. */
function extractUnicodeGlyph(png: PNG, cell: number): FontAtlasGlyph | null {
  const cellCol = cell & 15;
  const cellRow = cell >> 4;
  const pixels = new Uint8Array(8 * 8);
  let lastColumn = -1;
  for (let py = 0; py < 8; py += 1) {
    for (let px = 0; px < 8; px += 1) {
      let alpha = 0;
      for (let sy = 0; sy < 2; sy += 1) {
        for (let sx = 0; sx < 2; sx += 1) {
          alpha += alphaCoverage(png, cellCol * 16 + px * 2 + sx, cellRow * 16 + py * 2 + sy);
        }
      }
      const coverage = Math.round(alpha / 4);
      if (coverage > 0) lastColumn = Math.max(lastColumn, px);
      pixels[py * 8 + px] = coverage;
    }
  }
  if (lastColumn < 0) return null;
  return {
    advance: lastColumn + 2,
    width: 8,
    height: 8,
    ascent: 7,
    pixels,
  };
}

class MinecraftFontAtlas {
  private readonly glyphs = new Map<number, FontAtlasGlyph>();
  private readonly unicodePages = new Map<number, Map<number, FontAtlasGlyph> | null>();
  private readonly unicodeGlyphs = new Map<number, FontAtlasGlyph | null>();

  constructor() {
    for (const provider of MINECRAFT_BITMAP_FONT_PROVIDERS) {
      this.loadBitmapProvider(provider);
    }
  }

  private loadBitmapProvider(provider: MinecraftBitmapFontProvider): void {
    const png = readFontPng(ATLAS_VERSION, provider.file);
    if (!png) return;
    for (let row = 0; row < provider.rows.length; row += 1) {
      const chars = Array.from(provider.rows[row]!);
      const advances = provider.advances[row]!;
      for (let col = 0; col < chars.length; col += 1) {
        const codePoint = chars[col]!.codePointAt(0);
        if (!codePoint || this.glyphs.has(codePoint)) continue;
        const advance = Number.parseInt(advances[col] ?? "0", 16);
        if (advance <= 0) continue;
        this.glyphs.set(codePoint, extractBitmapGlyph(png, provider, row, col, advance));
      }
    }
  }

  private loadUnicodePage(page: number): Map<number, FontAtlasGlyph> | null {
    const cached = this.unicodePages.get(page);
    if (cached !== undefined) return cached;
    const file = `unicode_page_${page.toString(16).padStart(2, "0")}.png`;
    const png = readFontPng(UNICODE_ATLAS_VERSION, file);
    if (!png) {
      this.unicodePages.set(page, null);
      return null;
    }
    const glyphs = new Map<number, FontAtlasGlyph>();
    for (let cell = 0; cell < 256; cell += 1) {
      const glyph = extractUnicodeGlyph(png, cell);
      if (glyph) glyphs.set(cell, glyph);
    }
    this.unicodePages.set(page, glyphs);
    return glyphs;
  }

  private loadUnicodeGlyph(codePoint: number): FontAtlasGlyph | null {
    if (codePoint > 0xffff) return null;
    const cached = this.unicodeGlyphs.get(codePoint);
    if (cached !== undefined) return cached;
    const page = this.loadUnicodePage(codePoint >> 8);
    const glyph = page?.get(codePoint & 0xff) ?? null;
    this.unicodeGlyphs.set(codePoint, glyph);
    return glyph;
  }

  glyph(char: string): FontAtlasGlyph | null {
    const codePoint = char.codePointAt(0);
    if (codePoint === undefined) return null;
    const bitmap = this.glyphs.get(codePoint);
    if (bitmap) return bitmap;
    return this.loadUnicodeGlyph(codePoint);
  }

  get size(): number {
    return this.glyphs.size;
  }
}

let cachedAtlas: MinecraftFontAtlas | null | undefined;

/** Load the vanilla bitmap font sheets once; null when assets are unavailable. */
export function getMinecraftFontAtlas(): MinecraftFontAtlas | null {
  if (cachedAtlas !== undefined) return cachedAtlas;
  try {
    const atlas = new MinecraftFontAtlas();
    cachedAtlas = atlas.size > 0 ? atlas : null;
  } catch {
    cachedAtlas = null;
  }
  return cachedAtlas;
}
