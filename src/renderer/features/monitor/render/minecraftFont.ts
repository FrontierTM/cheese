import { findMinecraftBitmapGlyph, glyphWidth } from "@shared/minecraft";
import accentedPng from "minecraft-assets/minecraft-assets/data/1.21.4/font/accented.png";
import asciiPng from "minecraft-assets/minecraft-assets/data/1.21.4/font/ascii.png";
import nonlatinEuropeanPng from "minecraft-assets/minecraft-assets/data/1.21.4/font/nonlatin_european.png";
import { UNICODE_PAGE_URLS } from "./unicodePageUrls";

const BITMAP_SHEET_URLS: Record<string, string> = {
  "nonlatin_european.png": nonlatinEuropeanPng,
  "accented.png": accentedPng,
  "ascii.png": asciiPng,
};

/** Logical-pixel geometry for drawing one glyph with a CSS mask. */
export interface RendererFontGlyph {
  imageUrl: string;
  /** Sheet dimensions in logical pixels (Unicode pages are rendered at half scale). */
  sheetWidth: number;
  sheetHeight: number;
  /** Glyph cell mask position and size in logical pixels. */
  sourceX: number;
  sourceY: number;
  cellWidth: number;
  cellHeight: number;
  /** Distance from the cell top to the baseline. */
  ascent: number;
  /** Advance width in logical pixels, including the inter-glyph gap. */
  advance: number;
}

export function resolveRendererGlyph(codePoint: number): RendererFontGlyph | null {
  const bitmap = findMinecraftBitmapGlyph(codePoint);
  if (bitmap) {
    const provider = bitmap.provider;
    const imageUrl = BITMAP_SHEET_URLS[provider.file];
    if (imageUrl) {
      return {
        imageUrl,
        sheetWidth: provider.cellWidth * 16,
        sheetHeight: provider.cellHeight * provider.rows.length,
        sourceX: bitmap.col * provider.cellWidth,
        sourceY: bitmap.row * provider.cellHeight,
        cellWidth: provider.cellWidth,
        cellHeight: provider.cellHeight,
        ascent: provider.ascent,
        advance: bitmap.advance,
      };
    }
  }
  if (codePoint > 0xffff) return null;
  const page = UNICODE_PAGE_URLS[(codePoint >> 8).toString(16).padStart(2, "0")];
  if (!page) return null;
  const cell = codePoint & 0xff;
  return {
    imageUrl: page,
    sheetWidth: 128,
    sheetHeight: 128,
    sourceX: (cell % 16) * 8,
    sourceY: Math.floor(cell / 16) * 8,
    cellWidth: 8,
    cellHeight: 8,
    ascent: 7,
    advance: glyphWidth(String.fromCodePoint(codePoint)),
  };
}
