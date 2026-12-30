import type { ActionResult } from "@shared/contracts/models";
import {
  DEFAULT_LIVE_VIEW_SETTINGS,
  type LiveViewFrame,
  type LiveViewRenderResponse,
  type LiveViewSettings,
  type LiveViewState,
  type LiveViewStatus,
  readLiveViewSettingsInput,
} from "@shared/live/liveView";

/**
 * Preview-only stand-in for the live view main process: keeps persisted-style
 * settings in memory and paints a deterministic animated first-person scene
 * into a canvas so the live window can be recorded in a plain browser.
 */

const PREVIEW_LIVE_SETTINGS: LiveViewSettings = {
  ...DEFAULT_LIVE_VIEW_SETTINGS,
  width: 960,
  height: 540,
};

const PREVIEW_LIVE_SOURCE = "bot" as const;
const PREVIEW_LIVE_USERNAME = "CheeseMcpBot";

const PREVIEW_LIVE_STATUS: LiveViewStatus = {
  source: PREVIEW_LIVE_SOURCE,
  state: "ready",
  username: PREVIEW_LIVE_USERNAME,
  version: "1.21.4",
  message: null,
  warnings: [],
};

const PREVIEW_POSITION = { x: 128.4, y: 72, z: -64.2 };
const PREVIEW_YAW_DEGREES = 135;
const PREVIEW_PITCH_DEGREES = 12.5;

type Palette = Record<string, string>;

const PIXEL_ITEMS: Record<string, { art: string[]; palette: Palette }> = {
  sword: {
    art: [
      "......BB",
      ".....BWB",
      "....BWB.",
      "...BWB..",
      "..BWB...",
      ".GHG....",
      "GHG.....",
      "HG......",
    ],
    palette: { B: "#62e8df", W: "#c9fffb", G: "#d8b25a", H: "#7a5327" },
  },
  pickaxe: {
    art: [
      "..BBBB..",
      ".BWWWWB.",
      "B......B",
      "B...H..B",
      ".B.HH.B.",
      "..BHB...",
      "...HH...",
      "...H....",
    ],
    palette: { B: "#43c9d6", W: "#a6f7fb", H: "#7a5327" },
  },
  grass: {
    art: [
      "GGGGGGGG",
      "GLGGGLGG",
      "GGGGGGGG",
      "DDDDDDDD",
      "DBDDDDBD",
      "DDDDDDDD",
      "DDDBDDDD",
      "DDDDDDDD",
    ],
    palette: { G: "#5b9f3b", L: "#8acf62", D: "#8a5a35", B: "#6d4528" },
  },
  torches: {
    art: [
      "....YY..",
      "...YOY..",
      "...YOY..",
      "....YY..",
      "....HH..",
      "....HH..",
      "....HH..",
      "....HH..",
    ],
    palette: { Y: "#ffd85a", O: "#ff9f2e", H: "#8a5a2b" },
  },
  bread: {
    art: [
      "........",
      "..TTTT..",
      ".TLLTTT.",
      "TLLTTTTT",
      "TTTTTTTD",
      ".TTTTDD.",
      "..DDDD..",
      "........",
    ],
    palette: { T: "#c98a45", L: "#e8b56a", D: "#8d5a2a" },
  },
  planks: {
    art: [
      "TTTTTTTT",
      "TDTDTDTD",
      "TTTTTTTT",
      "DTDTDTDT",
      "TTTTTTTT",
      "TDTDTDTD",
      "TTTTTTTT",
      "DTDTDTDT",
    ],
    palette: { T: "#b98a52", D: "#8a6237" },
  },
  bucket: {
    art: [
      "........",
      "SSSSSSSS",
      "SBBBBBBs",
      "SBBBBBBS",
      ".SSSSSS.",
      "..SSSS..",
      "...SS...",
      "........",
    ],
    palette: { S: "#b8bcc2", s: "#8a9097", B: "#4c9fe8" },
  },
  apple: {
    art: [
      "....G...",
      "...GG...",
      "..RRRR..",
      ".RRRRRR.",
      ".RWRRRR.",
      ".RRRRRR.",
      "..RRRR..",
      "...RR...",
    ],
    palette: { G: "#4f9a3f", R: "#e24b4b", W: "#ff9a9a" },
  },
  pearl: {
    art: [
      "..BBBB..",
      ".BWWWWB.",
      "BWCCCCWB",
      "BWCCCCWB",
      "BWCCCCWB",
      "BWCCCCWB",
      ".BWWWWB.",
      "..BBBB..",
    ],
    palette: { B: "#1c6d76", W: "#7de8e0", C: "#2fb2b0" },
  },
};

const HOTBAR_ITEMS = [
  "sword",
  "pickaxe",
  "grass",
  "torches",
  "bread",
  "planks",
  "bucket",
  "apple",
  "pearl",
] as const;

const HEART_ART = [
  ".RR...RR.",
  "RWRR.RRRR",
  "RWRRRRRRR",
  "RRRRRRRRR",
  ".RRRRRRR.",
  "..RRRRR..",
  "...RRR...",
  "....R....",
];

const HEART_PALETTES: Record<"full" | "half" | "empty", Palette> = {
  full: { R: "#e13838", W: "#ff9a9a" },
  half: { R: "#e13838", W: "#ff9a9a" },
  empty: { R: "#3a2226", W: "#4a2c31" },
};

const HUNGER_ART = [
  "....MMMM.",
  "...MMMMM.",
  "..MMMMMM.",
  "..MMMMM..",
  ".WMMM....",
  "WW.......",
  "W........",
  ".........",
];

const HUNGER_FULL: Palette = { M: "#b06a35", W: "#e8dfca" };
const HUNGER_EMPTY: Palette = { M: "#3a2a20", W: "#3d3a34" };

let canvas: HTMLCanvasElement | null = null;
let context: CanvasRenderingContext2D | null = null;
let settings: LiveViewSettings = { ...PREVIEW_LIVE_SETTINGS };

function fill(
  ctx: CanvasRenderingContext2D,
  color: string,
  x: number,
  y: number,
  width: number,
  height: number,
): void {
  ctx.fillStyle = color;
  ctx.fillRect(Math.round(x), Math.round(y), Math.round(width), Math.round(height));
}

function drawPixelArt(
  ctx: CanvasRenderingContext2D,
  art: readonly string[],
  palette: Palette,
  x: number,
  y: number,
  pixel: number,
): void {
  for (let row = 0; row < art.length; row += 1) {
    const line = art[row] ?? "";
    for (let column = 0; column < line.length; column += 1) {
      const color = palette[line.charAt(column)];
      if (!color) continue;
      ctx.fillStyle = color;
      ctx.fillRect(
        Math.round(x + column * pixel),
        Math.round(y + row * pixel),
        Math.ceil(pixel),
        Math.ceil(pixel),
      );
    }
  }
}

function drawText(
  ctx: CanvasRenderingContext2D,
  value: string,
  x: number,
  y: number,
  font: string,
  color: string,
  align: CanvasTextAlign = "left",
  shadow = true,
): void {
  ctx.font = font;
  ctx.textAlign = align;
  ctx.textBaseline = "top";
  if (shadow) {
    ctx.fillStyle = "rgba(0, 0, 0, 0.72)";
    ctx.fillText(value, x + 1, y + 1);
  }
  ctx.fillStyle = color;
  ctx.fillText(value, x, y);
}

function getContext(width: number, height: number): CanvasRenderingContext2D {
  if (!canvas) canvas = document.createElement("canvas");
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  if (!context) context = canvas.getContext("2d");
  if (!context) throw new Error("Preview live view could not create a 2D canvas context.");
  return context;
}

function drawCloud(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  s: number,
): void {
  const white = "rgba(255, 255, 255, 0.88)";
  const shade = "rgba(224, 238, 250, 0.86)";
  fill(ctx, white, x + width * 0.15, y, width * 0.48, 8 * s);
  fill(ctx, white, x, y + 6 * s, width, 9 * s);
  fill(ctx, shade, x + width * 0.08, y + 13 * s, width * 0.82, 4 * s);
}

function drawSky(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  s: number,
  horizon: number,
  time: number,
): void {
  const sky = ctx.createLinearGradient(0, 0, 0, horizon);
  sky.addColorStop(0, "#3f7fd4");
  sky.addColorStop(0.62, "#78b1e8");
  sky.addColorStop(1, "#cde4f8");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, horizon + 1);

  const glow = 48 * s + Math.sin(time * 1.4) * 2 * s;
  fill(ctx, "rgba(255, 243, 176, 0.16)", w - 118 * s - glow, 34 * s - glow, glow * 2, glow * 2);
  fill(ctx, "rgba(255, 243, 176, 0.3)", w - 104 * s - glow * 0.55, 48 * s - glow * 0.55, glow * 1.1, glow * 1.1);
  fill(ctx, "#fff3b0", w - 96 * s, 56 * s, 26 * s, 26 * s);
  fill(ctx, "#fff8d6", w - 90 * s, 62 * s, 14 * s, 14 * s);

  const span = w + 150 * s;
  const cloudBases = [
    { x: 30, y: 40, width: 86 },
    { x: 210, y: 84, width: 62 },
    { x: 360, y: 32, width: 102 },
    { x: 560, y: 92, width: 70 },
    { x: 720, y: 48, width: 78 },
    { x: 900, y: 108, width: 58 },
  ];
  for (let index = 0; index < cloudBases.length; index += 1) {
    const cloud = cloudBases[index]!;
    const drift = time * (4.5 + (index % 3) * 0.9) * s;
    const rawX = cloud.x * s - drift;
    const wrappedX = (((rawX % span) + span) % span) - 110 * s;
    drawCloud(ctx, wrappedX, cloud.y * s, cloud.width * s, s);
  }
}

function drawTerrain(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  s: number,
  horizon: number,
): void {
  // Far hazy mountains.
  for (let x = 0; x < w; x += 10 * s) {
    const height =
      (18 + 11 * Math.sin(x / (92 * s) + 1.4) + 6 * Math.sin(x / (37 * s) + 0.3)) * s;
    const quantized = Math.max(4 * s, Math.round(height / (4 * s)) * 4 * s);
    fill(ctx, "#7d9fc0", x, horizon - quantized, 10 * s, quantized + 1);
  }
  // Near hills.
  for (let x = 0; x < w; x += 12 * s) {
    const height = (10 + 8 * Math.sin(x / (68 * s) + 2.4) + 4 * Math.sin(x / (24 * s))) * s;
    const quantized = Math.max(3 * s, Math.round(height / (3 * s)) * 3 * s);
    fill(ctx, "#5d9069", x, horizon - quantized, 12 * s, quantized + 1);
  }

  const ground = ctx.createLinearGradient(0, horizon, 0, h);
  ground.addColorStop(0, "#5f9d45");
  ground.addColorStop(0.55, "#4d8839");
  ground.addColorStop(1, "#3c742f");
  ctx.fillStyle = ground;
  ctx.fillRect(0, horizon, w, h - horizon);

  const grassShades = ["#5a973f", "#548f3a", "#65a64a", "#4a8433"];
  for (let index = 0; index < 180; index += 1) {
    const noiseX = Math.abs(Math.sin(index * 12.9898) * 43758.5453) % 1;
    const noiseY = Math.abs(Math.sin(index * 78.233) * 12543.123) % 1;
    const depth = Math.pow(noiseY, 1.45);
    const y = horizon + depth * (h - horizon);
    const blockWidth = (10 + depth * 26) * s;
    const blockHeight = (2 + depth * 4) * s;
    fill(
      ctx,
      grassShades[index % grassShades.length] ?? grassShades[0]!,
      noiseX * w - blockWidth / 2,
      y,
      blockWidth,
      blockHeight,
    );
  }

  // Dirt path running from the foreground toward the horizon.
  const pathEndX = w * 0.43;
  const pathStartX = w * 0.5;
  for (let y = horizon; y < h; y += 3 * s) {
    const t = (y - horizon) / (h - horizon);
    const centerX = pathStartX + (pathEndX - pathStartX) * t;
    const halfWidth = (4 + 76 * t) * s;
    const shade = Math.floor(t * 46) % 2 === 0 ? "#b3945f" : "#a58553";
    fill(ctx, shade, centerX - halfWidth, y, halfWidth * 2, 4 * s);
    fill(ctx, "#8f7345", centerX - halfWidth, y, 2.5 * s, 4 * s);
    fill(ctx, "#8f7345", centerX + halfWidth - 2.5 * s, y, 2.5 * s, 4 * s);
  }

  const flowerColors = ["#f4d35e", "#f26d6d", "#f7f2e7", "#a984e8"];
  for (let index = 0; index < 16; index += 1) {
    const noiseX = Math.abs(Math.sin(index * 31.7) * 9151.31) % 1;
    const noiseY = Math.abs(Math.sin(index * 17.3) * 4721.77) % 1;
    const x = noiseX * w;
    const y = horizon + (0.34 + noiseY * 0.56) * (h - horizon);
    if (Math.abs(x - (pathStartX + (pathEndX - pathStartX) * ((y - horizon) / (h - horizon)))) < 68 * s * ((y - horizon) / (h - horizon))) {
      continue;
    }
    fill(ctx, "#2f6b2b", x, y, 1.5 * s, 6 * s);
    fill(ctx, flowerColors[index % flowerColors.length] ?? "#f4d35e", x - 2 * s, y - 2 * s, 5.5 * s, 4 * s);
  }
}

function drawTree(
  ctx: CanvasRenderingContext2D,
  cx: number,
  baseY: number,
  scale: number,
  s: number,
): void {
  const k = scale * s;
  const trunkWidth = 9 * k;
  const trunkHeight = 30 * k;
  fill(ctx, "rgba(0, 0, 0, 0.18)", cx - 20 * k, baseY - 2 * k, 40 * k, 6 * k);
  fill(ctx, "#5f4127", cx - trunkWidth / 2, baseY - trunkHeight, trunkWidth, trunkHeight);
  fill(ctx, "#7a5634", cx - trunkWidth / 2, baseY - trunkHeight, 3 * k, trunkHeight);
  fill(ctx, "#4a311d", cx + trunkWidth / 2 - 2 * k, baseY - trunkHeight, 2 * k, trunkHeight);

  const top = baseY - trunkHeight;
  fill(ctx, "#2b6431", cx - 24 * k, top - 20 * k, 48 * k, 27 * k);
  fill(ctx, "#2b6431", cx - 16 * k, top - 30 * k, 32 * k, 10 * k);
  fill(ctx, "#3c843e", cx - 20 * k, top - 18 * k, 18 * k, 12 * k);
  fill(ctx, "#4b9847", cx + 2 * k, top - 22 * k, 16 * k, 10 * k);
  fill(ctx, "#57a64f", cx - 12 * k, top - 27 * k, 12 * k, 5 * k);
  fill(ctx, "#235228", cx - 24 * k, top + 2 * k, 48 * k, 5 * k);
}

function drawSheep(
  ctx: CanvasRenderingContext2D,
  cx: number,
  feetY: number,
  s: number,
  time: number,
): void {
  const k = s * 1.05;
  const sway = Math.sin(time * 0.7) * 2 * s;
  const x = cx + sway;
  fill(ctx, "rgba(0, 0, 0, 0.22)", x - 17 * k, feetY - 2 * k, 34 * k, 5 * k);

  const legColor = "#d9c3a8";
  fill(ctx, legColor, x - 12 * k, feetY - 11 * k, 4 * k, 11 * k);
  fill(ctx, legColor, x - 4 * k, feetY - 11 * k, 4 * k, 11 * k);
  fill(ctx, legColor, x + 5 * k, feetY - 11 * k, 4 * k, 11 * k);
  fill(ctx, legColor, x + 12 * k, feetY - 11 * k, 4 * k, 11 * k);

  fill(ctx, "#e9e7db", x - 16 * k, feetY - 25 * k, 31 * k, 15 * k);
  fill(ctx, "#f7f5ec", x - 12 * k, feetY - 28 * k, 22 * k, 6 * k);
  fill(ctx, "#d2d0c4", x - 16 * k, feetY - 13 * k, 31 * k, 3 * k);
  fill(ctx, "#f7f5ec", x - 20 * k, feetY - 22 * k, 6 * k, 9 * k);

  const headX = x + 11 * k;
  fill(ctx, "#f0eee3", headX - 2 * k, feetY - 28 * k, 12 * k, 5 * k);
  fill(ctx, "#c99577", headX, feetY - 24 * k, 10 * k, 9 * k);
  fill(ctx, "#b88467", headX + 2 * k, feetY - 17 * k, 6 * k, 3 * k);
  fill(ctx, "#2b2622", headX + 2 * k, feetY - 21 * k, 1.8 * k, 1.8 * k);
  fill(ctx, "#2b2622", headX + 6.2 * k, feetY - 21 * k, 1.8 * k, 1.8 * k);
}

function drawPlayer(
  ctx: CanvasRenderingContext2D,
  cx: number,
  feetY: number,
  s: number,
  time: number,
): { nameX: number; nameY: number } {
  const k = s * 1.45;
  const phase = time * 5.2;
  const stride = Math.sin(phase);
  const leftLift = Math.max(0, stride) * 2.2 * k;
  const rightLift = Math.max(0, -stride) * 2.2 * k;
  const bob = Math.abs(stride) * 1.1 * k;
  const base = feetY - bob;

  fill(ctx, "rgba(0, 0, 0, 0.24)", cx - 16 * k, feetY - 2 * k, 32 * k, 5 * k);

  // Legs and shoes.
  fill(ctx, "#2c3f8f", cx - 5 * k, base - 15 * k - leftLift, 4.4 * k, 12 * k);
  fill(ctx, "#25262e", cx - 5 * k, base - 4.5 * k - leftLift, 4.4 * k, 4.5 * k);
  fill(ctx, "#2c3f8f", cx + 0.6 * k, base - 15 * k - rightLift, 4.4 * k, 12 * k);
  fill(ctx, "#25262e", cx + 0.6 * k, base - 4.5 * k - rightLift, 4.4 * k, 4.5 * k);

  // Torso.
  fill(ctx, "#38a6c6", cx - 5.2 * k, base - 28 * k, 10.4 * k, 14 * k);
  fill(ctx, "#4ab8d8", cx - 5.2 * k, base - 28 * k, 10.4 * k, 3 * k);
  fill(ctx, "#2a8dab", cx + 2.4 * k, base - 25 * k, 2.8 * k, 11 * k);
  fill(ctx, "#4b3525", cx - 5.2 * k, base - 15.5 * k, 10.4 * k, 2 * k);

  // Arms (swing opposite the legs).
  const armSwing = stride * 1.6 * k;
  fill(ctx, "#2f98b8", cx - 8.4 * k, base - 27 * k + armSwing, 3.2 * k, 5.5 * k);
  fill(ctx, "#d9a07a", cx - 8.4 * k, base - 21.5 * k + armSwing, 3.2 * k, 6.5 * k);
  fill(ctx, "#2f98b8", cx + 5.2 * k, base - 27 * k - armSwing, 3.2 * k, 5.5 * k);
  fill(ctx, "#d9a07a", cx + 5.2 * k, base - 21.5 * k - armSwing, 3.2 * k, 6.5 * k);

  // Head, hair, and face.
  fill(ctx, "#d9a07a", cx - 5.4 * k, base - 40 * k, 10.8 * k, 12 * k);
  fill(ctx, "#5b3b25", cx - 5.4 * k, base - 40 * k, 10.8 * k, 4.6 * k);
  fill(ctx, "#4b2f1d", cx - 5.4 * k, base - 36 * k, 2 * k, 5.5 * k);
  fill(ctx, "#4b2f1d", cx + 3.4 * k, base - 36 * k, 2 * k, 5.5 * k);
  fill(ctx, "#2b211c", cx - 2.8 * k, base - 34.2 * k, 1.7 * k, 1.8 * k);
  fill(ctx, "#2b211c", cx + 1.1 * k, base - 34.2 * k, 1.7 * k, 1.8 * k);
  fill(ctx, "#a46f52", cx - 1.2 * k, base - 30.4 * k, 2.4 * k, 1.1 * k);

  return { nameX: cx, nameY: base - 40 * k - 13 * s };
}

function drawFlowerAndEntities(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  s: number,
  time: number,
  settings: LiveViewSettings,
): void {
  const playerX = w * 0.63 + Math.sin(time * 0.65) * 6 * s;
  const playerFeetY = h * 0.69;
  drawSheep(ctx, w * 0.28 + Math.sin(time * 0.4) * 3 * s, h * 0.655, s, time);
  const label = drawPlayer(ctx, playerX, playerFeetY, s, time);

  const font = `${Math.round(9.5 * s)}px Minecraft, ui-monospace, monospace`;
  ctx.font = font;
  const playerNameWidth = ctx.measureText("Alex").width;
  const sheepNameWidth = ctx.measureText("Sheep").width;

  if (settings.nametags !== "off") {
    const plateWidth = playerNameWidth + 10 * s;
    const plateHeight = 14 * s;
    fill(
      ctx,
      "rgba(12, 14, 18, 0.62)",
      label.nameX - plateWidth / 2,
      label.nameY - plateHeight / 2,
      plateWidth,
      plateHeight,
    );
    drawText(
      ctx,
      "Alex",
      label.nameX,
      label.nameY - plateHeight / 2 + 2.4 * s,
      font,
      "#ffffff",
      "center",
    );
  }
  if (settings.nametags === "all") {
    const sheepX = w * 0.28 + Math.sin(time * 0.4) * 3 * s;
    const plateWidth = sheepNameWidth + 10 * s;
    const y = h * 0.655 - 43 * s;
    fill(ctx, "rgba(12, 14, 18, 0.62)", sheepX - plateWidth / 2, y, plateWidth, 14 * s);
    drawText(
      ctx,
      "Sheep",
      sheepX,
      y + 2.4 * s,
      font,
      "#ffffff",
      "center",
    );
  }
}

function drawFirstPersonHand(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  s: number,
  time: number,
): void {
  const bob = Math.sin(time * 2.3) * 2.4 * s;
  const handX = w - 58 * s;
  const handY = h - 32 * s + bob;

  // Sleeve and hand reaching in from the bottom-right corner.
  const startX = w - 4 * s;
  const startY = h + 8 * s;
  for (let index = 0; index < 7; index += 1) {
    const t = index / 6;
    const size = (18 - index * 1.4) * s;
    const x = startX + (handX - startX) * t;
    const y = startY + (handY - startY) * t;
    const color = index < 4 ? (index % 2 === 0 ? "#2f95b5" : "#3ba8c6") : "#d9a07a";
    fill(ctx, color, x - size / 2, y - size / 2, size, size);
  }
  fill(ctx, "#f0be98", handX - 6 * s, handY - 10 * s, 6 * s, 8 * s);

  // Held diamond pickaxe.
  ctx.save();
  ctx.translate(handX - 4 * s, handY - 6 * s);
  ctx.rotate(-0.54);
  fill(ctx, "#8a5a2b", -3.5 * s, -78 * s, 7 * s, 86 * s);
  fill(ctx, "#6b4220", -3.5 * s, -78 * s, 2.2 * s, 86 * s);
  fill(ctx, "#3fbfd0", -24 * s, -88 * s, 48 * s, 8 * s);
  fill(ctx, "#9df4f6", -18 * s, -92 * s, 36 * s, 5 * s);
  fill(ctx, "#2d9fb0", -28 * s, -82 * s, 9 * s, 14 * s);
  fill(ctx, "#2d9fb0", 19 * s, -82 * s, 9 * s, 14 * s);
  ctx.restore();
}

function drawHeart(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  s: number,
  kind: "full" | "half" | "empty",
): void {
  if (kind === "empty") {
    drawPixelArt(ctx, HEART_ART, HEART_PALETTES.empty, x, y, s);
    return;
  }
  if (kind === "half") {
    drawPixelArt(ctx, HEART_ART, HEART_PALETTES.empty, x, y, s);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, 5 * s, 8 * s);
    ctx.clip();
    drawPixelArt(ctx, HEART_ART, HEART_PALETTES.half, x, y, s);
    ctx.restore();
    return;
  }
  drawPixelArt(ctx, HEART_ART, HEART_PALETTES.full, x, y, s);
}

function drawHud(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  s: number,
  settings: LiveViewSettings,
  time: number,
): void {
  if (!settings.includeHud) return;

  // Crosshair.
  const crossX = Math.round(w / 2);
  const crossY = Math.round(h / 2);
  fill(ctx, "rgba(0, 0, 0, 0.6)", crossX - 5 * s, crossY - 1 * s, 10 * s, 2 * s);
  fill(ctx, "rgba(0, 0, 0, 0.6)", crossX - 1 * s, crossY - 5 * s, 2 * s, 10 * s);
  fill(ctx, "rgba(255, 255, 255, 0.88)", crossX - 4 * s, crossY - 0.5 * s, 8 * s, 1 * s);
  fill(ctx, "rgba(255, 255, 255, 0.88)", crossX - 0.5 * s, crossY - 4 * s, 1 * s, 8 * s);

  // Chat box.
  const chatFont = `${Math.round(10 * s)}px Minecraft, ui-monospace, monospace`;
  const chatLines = [
    "<Alex> chunk borders fixed after relog",
    "<CheeseMcpBot> screenshot pipeline looks clean",
  ];
  ctx.font = chatFont;
  const lineHeight = 14 * s;
  let chatY = h - 102 * s;
  for (const line of chatLines) {
    const width = ctx.measureText(line).width + 8 * s;
    fill(ctx, "rgba(0, 0, 0, 0.36)", 6 * s, chatY, width, lineHeight);
    drawText(ctx, line, 10 * s, chatY + 2.2 * s, chatFont, "#f4f4f4");
    chatY += lineHeight;
  }

  // Sidebar scoreboard.
  const boardWidth = 112 * s;
  const boardX = w - boardWidth - 8 * s;
  const boardY = 14 * s;
  fill(ctx, "rgba(10, 12, 16, 0.48)", boardX, boardY, boardWidth, 74 * s);
  drawText(
    ctx,
    "Cheese SMP",
    boardX + boardWidth / 2,
    boardY + 4 * s,
    `${Math.round(9.5 * s)}px Minecraft, ui-monospace, monospace`,
    "#ffe066",
    "center",
  );
  const boardFont = `${Math.round(8.5 * s)}px Minecraft, ui-monospace, monospace`;
  const rows: Array<[string, string]> = [
    ["Online", "12"],
    ["Ping", "38 ms"],
    ["XYZ", "128 72 -64"],
    ["Biome", "Overworld"],
  ];
  rows.forEach(([label, value], index) => {
    const rowY = boardY + (18 + index * 12) * s;
    drawText(ctx, label, boardX + 5 * s, rowY, boardFont, "#e7e7e7");
    drawText(ctx, value, boardX + boardWidth - 5 * s, rowY, boardFont, "#ff7d7d", "right");
  });

  // Hotbar and vitals.
  const hotbarWidth = 180 * s;
  const hotbarHeight = 22 * s;
  const hotbarX = (w - hotbarWidth) / 2;
  const hotbarY = h - 8 * s - hotbarHeight;
  fill(ctx, "rgba(12, 14, 18, 0.62)", hotbarX, hotbarY, hotbarWidth, hotbarHeight);
  const slotSize = 20 * s;
  for (let index = 0; index < 9; index += 1) {
    const slotX = hotbarX + index * slotSize;
    const selected = index === 2;
    fill(
      ctx,
      selected ? "rgba(255, 255, 255, 0.16)" : "rgba(255, 255, 255, 0.05)",
      slotX + s,
      hotbarY + s,
      slotSize - 2 * s,
      hotbarHeight - 2 * s,
    );
    ctx.strokeStyle = selected ? "#ffffff" : "rgba(255, 255, 255, 0.28)";
    ctx.lineWidth = selected ? 2.4 * s : 1 * s;
    ctx.strokeRect(
      Math.round(slotX) + 0.5,
      Math.round(hotbarY) + 0.5,
      Math.round(slotSize),
      Math.round(hotbarHeight),
    );
    const item = PIXEL_ITEMS[HOTBAR_ITEMS[index] ?? "sword"];
    if (item) {
      const pixel = 1.8 * s;
      drawPixelArt(
        ctx,
        item.art,
        item.palette,
        slotX + (slotSize - 8 * pixel) / 2,
        hotbarY + (hotbarHeight - 8 * pixel) / 2,
        pixel,
      );
    }
    if (index === 3) {
      drawText(
        ctx,
        "23",
        slotX + slotSize - 3 * s,
        hotbarY + hotbarHeight - 11 * s,
        `${Math.round(8 * s)}px Minecraft, ui-monospace, monospace`,
        "#ffffff",
        "right",
      );
    }
  }

  // XP bar and level.
  const xpY = hotbarY - 6 * s;
  fill(ctx, "rgba(0, 0, 0, 0.62)", hotbarX, xpY, hotbarWidth, 4 * s);
  fill(ctx, "#7fdd3a", hotbarX + 1 * s, xpY + 1 * s, (hotbarWidth - 2 * s) * 0.82, 2 * s);
  fill(ctx, "#b6f56d", hotbarX + 1 * s, xpY + 1 * s, (hotbarWidth - 2 * s) * 0.82, 0.8 * s);
  drawText(
    ctx,
    "27",
    w / 2,
    xpY - 12 * s,
    `700 ${Math.round(10 * s)}px Minecraft, ui-monospace, monospace`,
    "#8dff52",
    "center",
  );

  // Hearts (17 health → 8 full, 1 half, 1 empty).
  const heartPixel = 1.05 * s;
  const heartStep = 8.6 * s;
  const vitalsY = xpY - 15 * s;
  for (let index = 0; index < 10; index += 1) {
    const kind = index < 8 ? "full" : index === 8 ? "half" : "empty";
    drawHeart(ctx, hotbarX + index * heartStep, vitalsY, heartPixel, kind);
  }

  // Hunger (14 food → 7 full, 3 empty).
  const hungerStartX = hotbarX + hotbarWidth - 10 * heartStep + 0.5 * s;
  for (let index = 0; index < 10; index += 1) {
    const palette = index < 7 ? HUNGER_FULL : HUNGER_EMPTY;
    drawPixelArt(
      ctx,
      HUNGER_ART,
      palette,
      hungerStartX + index * heartStep,
      vitalsY - 0.5 * s,
      heartPixel,
    );
  }

  if (settings.showDebug) drawDebugOverlay(ctx, s, settings, time);
  if (settings.showTabList) drawTabList(ctx, w, s);
}

function drawDebugOverlay(
  ctx: CanvasRenderingContext2D,
  s: number,
  settings: LiveViewSettings,
  time: number,
): void {
  const font = `${Math.round(8.5 * s)}px ui-monospace, monospace`;
  const lines = [
    `Minecraft 1.21.4 (Cheese Live View)`,
    `FPS ${settings.fps} · ${settings.width}×${settings.height} · FoV ${settings.fov}°`,
    `XYZ: 128.400 / 72.000 / -64.200`,
    `Facing: south (-135.0 / 12.5)`,
    `Chunk: 8 4 -5 · View distance ${settings.viewDistance} chunks`,
    `Source: bot · CheeseMcpBot · ${
      Math.floor(time * 10) % 2 === 0 ? "streaming" : "streaming▮"
    }`,
  ];
  ctx.font = font;
  let width = 0;
  for (const line of lines) width = Math.max(width, ctx.measureText(line).width);
  const lineHeight = 11 * s;
  const panelX = 6 * s;
  const panelY = 8 * s;
  const panelWidth = width + 10 * s;
  const panelHeight = lines.length * lineHeight + 8 * s;
  fill(ctx, "rgba(8, 10, 14, 0.56)", panelX, panelY, panelWidth, panelHeight);
  lines.forEach((line, index) => {
    drawText(
      ctx,
      line,
      panelX + 5 * s,
      panelY + 4 * s + index * lineHeight,
      font,
      index === 0 ? "#9ff5c4" : "#f2f2f2",
    );
  });
}

function drawTabList(ctx: CanvasRenderingContext2D, w: number, s: number): void {
  const width = 188 * s;
  const x = (w - width) / 2;
  const y = 8 * s;
  const height = 84 * s;
  fill(ctx, "rgba(8, 10, 14, 0.5)", x, y, width, height);
  drawText(
    ctx,
    "Cheese SMP",
    w / 2,
    y + 5 * s,
    `${Math.round(10 * s)}px Minecraft, ui-monospace, monospace`,
    "#ffe066",
    "center",
  );
  drawText(
    ctx,
    "12 players online",
    w / 2,
    y + 17 * s,
    `${Math.round(8 * s)}px Minecraft, ui-monospace, monospace`,
    "#d7d7d7",
    "center",
  );

  const players: Array<{ name: string; ping: string; head: string }> = [
    { name: "SteveBuilds", ping: "24 ms", head: "#39a8c8" },
    { name: "Alex", ping: "31 ms", head: "#c98a5b" },
    { name: "CheeseMcpBot", ping: "38 ms", head: "#7c5cd6" },
  ];
  const rowFont = `${Math.round(8.5 * s)}px Minecraft, ui-monospace, monospace`;
  players.forEach((player, index) => {
    const rowY = y + (28 + index * 16) * s;
    fill(ctx, player.head, x + 8 * s, rowY, 10 * s, 10 * s);
    drawText(ctx, player.name, x + 23 * s, rowY + 0.5 * s, rowFont, "#ffffff");
    drawText(ctx, player.ping, x + width - 8 * s, rowY + 0.5 * s, rowFont, "#8dff52", "right");
  });
}

function renderFrame(
  settings: LiveViewSettings,
  timeSeconds: number,
): LiveViewFrame {
  const startedAt = performance.now();
  const width = settings.width;
  const height = settings.height;
  const s = height / 360;
  const ctx = getContext(width, height);
  ctx.imageSmoothingEnabled = false;

  const horizon = Math.round(height * 0.52);
  drawSky(ctx, width, height, s, horizon, timeSeconds);
  drawTerrain(ctx, width, height, s, horizon);
  drawTree(ctx, width * 0.09, height * 0.615, 1.1, s);
  drawTree(ctx, width * 0.86, height * 0.585, 0.9, s);
  drawTree(ctx, width * 0.72, height * 0.545, 0.62, s);
  drawFlowerAndEntities(ctx, width, height, s, timeSeconds, settings);
  drawFirstPersonHand(ctx, width, height, s, timeSeconds);
  drawHud(ctx, width, height, s, settings, timeSeconds);

  const frameCanvas = canvas;
  if (!frameCanvas) throw new Error("Preview live view canvas was not initialized.");
  const dataUrl = frameCanvas.toDataURL("image/jpeg", settings.quality / 100);
  const imageBase64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
  const renderMs = Math.round((performance.now() - startedAt) * 10) / 10;

  return {
    imageBase64,
    mimeType: "image/jpeg",
    meta: {
      source: PREVIEW_LIVE_SOURCE,
      username: PREVIEW_LIVE_USERNAME,
      capturedAt: Date.now(),
      width,
      height,
      bytes: Math.floor((imageBase64.length * 3) / 4),
      renderMs,
      position: PREVIEW_POSITION,
      yawDegrees: PREVIEW_YAW_DEGREES,
      pitchDegrees: PREVIEW_PITCH_DEGREES,
      warnings: PREVIEW_LIVE_STATUS.warnings,
    },
  };
}

export function previewLiveViewState(): LiveViewState {
  return {
    settings: { ...settings },
    status: { ...PREVIEW_LIVE_STATUS, warnings: [...PREVIEW_LIVE_STATUS.warnings] },
  };
}

export function updatePreviewLiveViewSettings(
  value: unknown,
): ActionResult<{ settings: LiveViewSettings }> {
  const parsed = readLiveViewSettingsInput(value);
  if (!parsed.ok) {
    return {
      ok: false,
      error: {
        code: "invalid_live_view_settings",
        title: "Check the live view settings",
        message: parsed.message,
      },
    };
  }
  settings = { ...parsed.settings };
  return { ok: true, data: { settings: { ...settings } } };
}

export function renderPreviewLiveFrame(): LiveViewRenderResponse {
  try {
    const frame = renderFrame(settings, performance.now() / 1000);
    return {
      status: "frame",
      frame,
      live: { ...PREVIEW_LIVE_STATUS, warnings: [...PREVIEW_LIVE_STATUS.warnings] },
    };
  } catch (error) {
    return {
      status: "error",
      live: {
        ...PREVIEW_LIVE_STATUS,
        state: "error",
        message: error instanceof Error ? error.message : String(error),
      },
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

/** Test hook: resets preview settings. */
export function resetPreviewLiveView(): void {
  settings = { ...PREVIEW_LIVE_SETTINGS };
}
