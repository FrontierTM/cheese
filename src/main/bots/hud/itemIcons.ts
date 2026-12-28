import { BOT_RENDERER_VERSION } from "../constants";
import { getRendererInternals } from "../entities/internals";

export interface ItemIcon {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
}

/** Resolve item sprites through the upstream cache-backed texture loader. */
export class ItemIconResolver {
  resolve(itemName: string): ItemIcon | null {
    try {
      const texture = getRendererInternals().items.itemTexture(
        BOT_RENDERER_VERSION,
        itemName.replace(/^minecraft:/, ""),
      );
      if (!texture?.data || !texture.width || !texture.height) return null;
      return texture as ItemIcon;
    } catch {
      return null;
    }
  }
}
