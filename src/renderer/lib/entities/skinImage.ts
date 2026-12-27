const skinImageCache = new Map<string, Promise<HTMLImageElement>>();

/** Load and cache a skin texture image for the Canvas2D skin renderer. */
export function loadSkinImage(url: string): Promise<HTMLImageElement> {
  const cached = skinImageCache.get(url);
  if (cached) return cached;
  const pending = new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Failed to load player skin."));
    image.src = url;
  });
  pending.catch(() => {
    skinImageCache.delete(url);
  });
  skinImageCache.set(url, pending);
  return pending;
}

/** Pre-1.8 skins are 2:1 (64×32) and have no hat/outer layer. */
export function isLegacySkin(image: HTMLImageElement): boolean {
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  return width === height * 2;
}
