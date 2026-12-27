/**
 * Generates every raster brand asset from the SVG sources in
 * `assets/branding`.
 *
 * Usage: bun run scripts/build-brand-assets.ts
 *
 * Outputs (all inside assets/branding):
 *   icon.png, icon-1024.png, icon.ico, favicon.png, favicon.svg,
 *   icon.iconset/*.png, brand-preview.png
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const BRAND_DIR = fileURLToPath(new URL("../assets/branding/", import.meta.url));
const ICONSET_DIR = join(BRAND_DIR, "icon.iconset");
const ICON_SOURCE = join(BRAND_DIR, "icon-source.svg");
const PREVIEW_SOURCE = join(BRAND_DIR, "brand-preview.svg");

const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256] as const;
const PREVIEW_SIZE = { width: 1600, height: 1360 } as const;

/** macOS iconset manifest: file name -> pixel size. */
const ICONSET_FILES = [
  ["icon_16x16.png", 16],
  ["icon_16x16@2x.png", 32],
  ["icon_32x32.png", 32],
  ["icon_32x32@2x.png", 64],
  ["icon_128x128.png", 128],
  ["icon_128x128@2x.png", 256],
  ["icon_256x256.png", 256],
  ["icon_256x256@2x.png", 512],
  ["icon_512x512.png", 512],
  ["icon_512x512@2x.png", 1024],
] as const;

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * The icon source declares a 1024x1024 raster. Rewrite width/height so sharp
 * rasterizes the vector at the exact target size instead of downscaling a
 * large bitmap (crisper 16-32px icons).
 */
function atSize(svg: string, size: number): string {
  return svg.replace(/width="\d+"\s+height="\d+"/, `width="${size}" height="${size}"`);
}

async function rasterize(svg: string, size: number): Promise<Buffer> {
  return sharp(Buffer.from(atSize(svg, size)), { density: 72 })
    .png()
    .toBuffer();
}

interface IcoImage {
  size: number;
  png: Buffer;
}

/**
 * Pack PNG frames into a Windows ICO container.
 *
 * Layout: ICONDIR (6 bytes) + ICONDIRENTRY * n (16 bytes each) + PNG payloads.
 * A dimension byte of 0 encodes 256px. PNG-compressed entries are supported by
 * Windows Vista+ and are the standard way to embed 256px icons.
 */
function packIco(images: readonly IcoImage[]): Buffer {
  const directory = Buffer.alloc(6 + images.length * 16);
  directory.writeUInt16LE(0, 0); // reserved
  directory.writeUInt16LE(1, 2); // resource type: icon
  directory.writeUInt16LE(images.length, 4);

  let offset = directory.length;
  for (let index = 0; index < images.length; index++) {
    const { size, png } = images[index] as IcoImage;
    const entry = 6 + index * 16;
    directory.writeUInt8(size >= 256 ? 0 : size, entry); // width
    directory.writeUInt8(size >= 256 ? 0 : size, entry + 1); // height
    directory.writeUInt8(0, entry + 2); // palette size (0 = truecolor)
    directory.writeUInt8(0, entry + 3); // reserved
    directory.writeUInt16LE(1, entry + 4); // color planes
    directory.writeUInt16LE(32, entry + 6); // bits per pixel
    directory.writeUInt32LE(png.length, entry + 8); // payload size
    directory.writeUInt32LE(offset, entry + 12); // payload offset
    offset += png.length;
  }

  return Buffer.concat([directory, ...images.map((image) => image.png)]);
}

/** Parse an ICO buffer and assert its header, directory and PNG payloads. */
function verifyIco(ico: Buffer, expectedSizes: readonly number[]): number[] {
  const fail = (message: string): never => {
    throw new Error(`ICO verification failed: ${message}`);
  };
  if (ico.length < 6) fail("file is shorter than an ICONDIR header");
  if (ico.readUInt16LE(0) !== 0) fail("reserved field must be 0");
  if (ico.readUInt16LE(2) !== 1) fail("resource type must be 1 (icon)");
  const count = ico.readUInt16LE(4);
  if (count !== expectedSizes.length) {
    fail(`expected ${expectedSizes.length} entries, found ${count}`);
  }

  const sizes: number[] = [];
  let payloadCursor = 6 + count * 16;
  for (let index = 0; index < count; index++) {
    const entry = 6 + index * 16;
    const width = ico.readUInt8(entry) || 256;
    const height = ico.readUInt8(entry + 1) || 256;
    const planes = ico.readUInt16LE(entry + 4);
    const bits = ico.readUInt16LE(entry + 6);
    const bytes = ico.readUInt32LE(entry + 8);
    const offset = ico.readUInt32LE(entry + 12);

    if (width !== height) fail(`entry ${index} is not square (${width}x${height})`);
    if (width !== expectedSizes[index])
      fail(`entry ${index} is ${width}px, expected ${expectedSizes[index]}px`);
    if (planes !== 1 || bits !== 32) fail(`entry ${index} should be 1 plane / 32-bit`);
    if (offset !== payloadCursor)
      fail(`entry ${index} offset ${offset} is not contiguous (${payloadCursor})`);
    if (offset + bytes > ico.length) fail(`entry ${index} payload runs past EOF`);

    const payload = ico.subarray(offset, offset + bytes);
    if (!payload.subarray(0, 8).equals(PNG_SIGNATURE)) fail(`entry ${index} is not a PNG payload`);
    if (payload.subarray(12, 16).toString("ascii") !== "IHDR")
      fail(`entry ${index} PNG lacks IHDR`);
    const pngWidth = payload.readUInt32BE(16);
    const pngHeight = payload.readUInt32BE(20);
    if (pngWidth !== width || pngHeight !== height) {
      fail(`entry ${index} PNG is ${pngWidth}x${pngHeight}, directory says ${width}x${height}`);
    }

    sizes.push(width);
    payloadCursor += bytes;
  }
  if (payloadCursor !== ico.length) fail("unexpected trailing bytes after last payload");
  return sizes;
}

async function assertPng(filePath: string, width: number, height: number): Promise<void> {
  const meta = await sharp(filePath).metadata();
  if (meta.format !== "png") throw new Error(`${filePath}: expected PNG, found ${meta.format}`);
  if (meta.width !== width || meta.height !== height) {
    throw new Error(`${filePath}: expected ${width}x${height}, found ${meta.width}x${meta.height}`);
  }
}

async function main(): Promise<void> {
  const iconSource = await readFile(ICON_SOURCE, "utf8");
  if (!iconSource.includes('viewBox="0 0 1024 1024"')) {
    throw new Error('icon-source.svg must keep viewBox="0 0 1024 1024"');
  }

  await mkdir(ICONSET_DIR, { recursive: true });

  // Rasterize each needed pixel size once, straight from the vector source.
  const neededSizes = [
    ...new Set<number>([...ICO_SIZES, ...ICONSET_FILES.map(([, size]) => size), 64, 512, 1024]),
  ].sort((a, b) => a - b);
  const frames = new Map<number, Buffer>();
  for (const size of neededSizes) {
    frames.set(size, await rasterize(iconSource, size));
  }
  const frame = (size: number): Buffer => {
    const buffer = frames.get(size);
    if (!buffer) throw new Error(`No rendered frame for ${size}px`);
    return buffer;
  };

  // Linux / generic icon (512) and master PNG (1024).
  await writeFile(join(BRAND_DIR, "icon.png"), frame(512));
  await writeFile(join(BRAND_DIR, "icon-1024.png"), frame(1024));
  await writeFile(join(BRAND_DIR, "favicon.png"), frame(64));

  // favicon.svg mirrors the app icon with compact intrinsic dimensions.
  const faviconSvg = iconSource.replace(/width="1024"\s+height="1024"/, 'width="64" height="64"');
  await writeFile(join(BRAND_DIR, "favicon.svg"), faviconSvg, "utf8");

  // Windows multi-resolution icon.
  const ico = packIco(ICO_SIZES.map((size) => ({ size, png: frame(size) })));
  const icoPath = join(BRAND_DIR, "icon.ico");
  await writeFile(icoPath, ico);

  // macOS iconset.
  for (const [name, size] of ICONSET_FILES) {
    await writeFile(join(ICONSET_DIR, name), frame(size));
  }

  // Team preview sheet, rasterized from its SVG source.
  const previewSource = await readFile(PREVIEW_SOURCE);
  const preview = await sharp(previewSource, { density: 72 }).png().toBuffer();
  await writeFile(join(BRAND_DIR, "brand-preview.png"), preview);

  // ---- Verification (reads everything back from disk) ----------------------
  const writtenIco = await readFile(icoPath);
  const icoSizes = verifyIco(writtenIco, ICO_SIZES);
  console.log(
    `icon.ico     OK  ${writtenIco.length} bytes, ${icoSizes.length} entries: [${icoSizes.join(", ")}]`,
  );

  await assertPng(join(BRAND_DIR, "icon.png"), 512, 512);
  await assertPng(join(BRAND_DIR, "icon-1024.png"), 1024, 1024);
  await assertPng(join(BRAND_DIR, "favicon.png"), 64, 64);
  await assertPng(join(BRAND_DIR, "brand-preview.png"), PREVIEW_SIZE.width, PREVIEW_SIZE.height);
  for (const [name, size] of ICONSET_FILES) {
    await assertPng(join(ICONSET_DIR, name), size, size);
  }
  console.log(`icon.png     OK  512x512`);
  console.log(`icon-1024    OK  1024x1024`);
  console.log(`favicon.png  OK  64x64`);
  console.log(`iconset      OK  ${ICONSET_FILES.length} files: 16/32/128/256/512 (+@2x)`);
  console.log(`preview      OK  ${PREVIEW_SIZE.width}x${PREVIEW_SIZE.height}`);
}

await main();
