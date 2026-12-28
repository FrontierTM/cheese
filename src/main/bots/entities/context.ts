import { Vec3 } from "vec3";
import type { ItemIconResolver } from "../hud/itemIcons";
import type { MineflayerBot, NametagMode } from "../types";
import {
  billboardQuad,
  getBlockModelMesh,
  MeshBuilder,
  type RgbaTexture,
  transformLocalMesh,
  type UpstreamRenderAssets,
  WHITE_TEXTURE,
  type WorldMesh,
} from "./blockModels";
import { clamp, type Vec3Like } from "./geometry";
import type { HeadlessRendererInternals } from "./internals";
import type { EntityBlockState, EntityDisplayData, EntityTextDisplayData } from "./metadata";

export interface FrameLike {
  width: number;
  height: number;
  data: Uint8ClampedArray;
  zbuffer: Float32Array;
  _clip?: Float32Array;
}

export interface EntityRenderResult {
  rendered: number;
  nametags: number;
  displayEntities: number;
  physicsEntities: number;
  proxies: number;
  textDisplays: number;
}

export interface TextDisplayRenderItem {
  entity: Record<string, any>;
  data: EntityTextDisplayData;
  display: EntityDisplayData;
  position: Vec3;
  distance: number;
}

export interface RenderContext {
  bot: MineflayerBot;
  frame: FrameLike;
  vp: Float32Array;
  assets: UpstreamRenderAssets;
  internals: HeadlessRendererInternals;
  version: string;
  rendererVersion: string;
  bedrockReady: boolean;
  includeSelf: boolean;
  nametags: NametagMode;
  fov: number;
  now: number;
  icons: ItemIconResolver;
  eye: Vec3;
  basis: { right: Vec3; up: Vec3 };
  lightFactor: number;
  heightmap: { top(x: number, z: number): number };
  atlasTexture: RgbaTexture;
  result: EntityRenderResult;
  textDisplays: TextDisplayRenderItem[];
}

const COLOR_OVERRIDES: Record<string, [number, number, number]> = {
  zombie: [0.37, 0.55, 0.36],
  husk: [0.58, 0.5, 0.35],
  drowned: [0.3, 0.55, 0.6],
  creeper: [0.35, 0.72, 0.32],
  skeleton: [0.8, 0.8, 0.76],
  stray: [0.78, 0.84, 0.86],
  spider: [0.26, 0.22, 0.2],
  cave_spider: [0.2, 0.22, 0.34],
  enderman: [0.12, 0.1, 0.16],
  blaze: [0.95, 0.68, 0.2],
  slime: [0.45, 0.8, 0.35],
  magma_cube: [0.85, 0.35, 0.12],
  villager: [0.62, 0.45, 0.3],
  wandering_trader: [0.36, 0.42, 0.62],
  iron_golem: [0.82, 0.83, 0.82],
  pig: [0.92, 0.65, 0.68],
  cow: [0.5, 0.36, 0.24],
  sheep: [0.9, 0.9, 0.86],
  chicken: [0.94, 0.94, 0.9],
  ghast: [0.92, 0.92, 0.94],
  player: [0.3, 0.62, 0.74],
};

export function brightnessClamp(value: number): number {
  return clamp(Number.isFinite(value) ? value : 1, 0.12, 1.3);
}

export function colorFromName(name: string): [number, number, number] {
  const override = COLOR_OVERRIDES[name];
  if (override) return override;
  let hash = 2166136261;
  for (let index = 0; index < name.length; index += 1) {
    hash ^= name.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  const hue = ((hash >>> 0) % 360) / 360;
  const saturation = 0.48;
  const lightness = 0.56;
  const q =
    lightness < 0.5
      ? lightness * (1 + saturation)
      : lightness + saturation - lightness * saturation;
  const p = 2 * lightness - q;
  const channel = (t: number): number => {
    let value = t;
    if (value < 0) value += 1;
    if (value > 1) value -= 1;
    if (value < 1 / 6) return p + (q - p) * 6 * value;
    if (value < 1 / 2) return q;
    if (value < 2 / 3) return p + (q - p) * (2 / 3 - value) * 6;
    return p;
  };
  return [channel(hue + 1 / 3), channel(hue), channel(hue - 1 / 3)];
}

export function shadeColor(
  color: [number, number, number],
  brightness: number,
): [number, number, number] {
  const factor = brightnessClamp(brightness);
  return [
    clamp(color[0] * factor, 0, 1),
    clamp(color[1] * factor, 0, 1),
    clamp(color[2] * factor, 0, 1),
  ];
}

export function positionOf(entity: Record<string, any>): Vec3 | null {
  const position = entity?.position;
  if (!position) return null;
  const x = Number(position.x);
  const y = Number(position.y);
  const z = Number(position.z);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
  return new Vec3(x, y, z);
}

export function entityLight(ctx: RenderContext, entity: Record<string, any>): number {
  try {
    return brightnessClamp(
      ctx.internals.light.entityBrightness(ctx.bot.world, entity, ctx.lightFactor, ctx.heightmap),
    );
  } catch {
    return 1;
  }
}

export function displayBrightness(
  ctx: RenderContext,
  entity: Record<string, any>,
  display: EntityDisplayData,
): number {
  if (display.brightnessOverride === null) return entityLight(ctx, entity);
  const override = display.brightnessOverride;
  const blockLight = (override >> 4) & 0x0f;
  const skyLight = (override >> 20) & 0x0f;
  const level = ctx.internals.light.combineLight(skyLight, blockLight, ctx.lightFactor);
  return brightnessClamp(ctx.internals.light.brightness(level));
}

export function renderMeshSafe(
  ctx: RenderContext,
  mesh: WorldMesh,
  texture: RgbaTexture,
  brightness: number,
  options: Record<string, any> = {},
): void {
  if (!mesh.positions.length || !mesh.indices.length) return;
  ctx.internals.raster.renderMesh(ctx.frame, ctx.vp, mesh, texture, {
    backfaceCull: false,
    brightness: brightnessClamp(brightness),
    ...options,
  });
}

export function renderColoredBuilder(
  ctx: RenderContext,
  builder: MeshBuilder,
  brightness: number,
): void {
  if (builder.isEmpty()) return;
  renderMeshSafe(ctx, builder.build(), WHITE_TEXTURE, brightness);
}

export function renderBlockMesh(
  ctx: RenderContext,
  block: EntityBlockState,
  mapPoint: (point: Vec3Like) => Vec3Like,
  brightness: number,
): boolean {
  const local = getBlockModelMesh(ctx.assets, block.name, block.properties);
  if (!local) return false;
  renderMeshSafe(ctx, transformLocalMesh(local, mapPoint), ctx.atlasTexture, brightness);
  return true;
}

export function fallbackBox(
  ctx: RenderContext,
  entity: Record<string, any>,
  position: Vec3Like,
  brightness: number,
  colorOverride?: [number, number, number],
  sizeOverride?: { width: number; height: number },
): void {
  const name = typeof entity.name === "string" ? entity.name : "unknown";
  const width =
    sizeOverride?.width ??
    (Number(entity.width) > 0
      ? Number(entity.width)
      : Number(entity.height) > 0
        ? Number(entity.height) * 0.6
        : 0.6);
  const height = sizeOverride?.height ?? (Number(entity.height) > 0 ? Number(entity.height) : 1.8);
  const color = colorOverride ?? colorFromName(name);
  const builder = new MeshBuilder();
  builder.box(
    { x: position.x, y: position.y + height / 2, z: position.z },
    { x: Math.max(0.15, width), y: Math.max(0.15, height), z: Math.max(0.15, width) },
    shadeColor(color, 1),
    Number(entity.yaw) || 0,
  );
  renderColoredBuilder(ctx, builder, brightness);
}

function scaleMeshAroundFeet(mesh: WorldMesh, origin: Vec3Like, scale: number): WorldMesh {
  if (scale === 1) return mesh;
  const positions = new Float32Array(mesh.positions.length);
  for (let index = 0; index < mesh.positions.length; index += 3) {
    positions[index] = origin.x + (mesh.positions[index]! - origin.x) * scale;
    positions[index + 1] = origin.y + (mesh.positions[index + 1]! - origin.y) * scale;
    positions[index + 2] = origin.z + (mesh.positions[index + 2]! - origin.z) * scale;
  }
  return { ...mesh, positions };
}

export function renderModeledEntity(
  ctx: RenderContext,
  entity: Record<string, any>,
  modelName: string,
  scale = 1,
): boolean {
  if (!ctx.bedrockReady) return false;
  let model: any = null;
  try {
    model = ctx.internals.entityModels.getEntityModel(modelName, ctx.version);
  } catch {
    model = null;
  }
  if (!model) return false;
  try {
    const mesh = ctx.internals.entityModels.composeEntityMesh(model, entity) as WorldMesh;
    const origin = positionOf(entity);
    const scaled = origin ? scaleMeshAroundFeet(mesh, origin, scale) : mesh;
    renderMeshSafe(ctx, scaled, model.texture, entityLight(ctx, entity));
    return true;
  } catch {
    return false;
  }
}

/** Resolve an item sprite through the upstream cache-backed texture loader. */
export function itemTexture(ctx: RenderContext, name: string): RgbaTexture | null {
  try {
    const loaded = ctx.internals.items.itemTexture(
      ctx.rendererVersion,
      name.replace(/^minecraft:/, ""),
    );
    if (loaded?.data && loaded.width && loaded.height) return loaded as RgbaTexture;
  } catch {
    // A missing or unreadable item texture should not abort entity rendering.
  }
  return null;
}

export function renderOrb(
  ctx: RenderContext,
  center: Vec3Like,
  size: number,
  texture: RgbaTexture,
  brightness = 1,
): void {
  const builder = new MeshBuilder();
  billboardQuad(builder, center, ctx.basis.right, ctx.basis.up, size, size);
  renderMeshSafe(ctx, builder.build(), texture, brightness, {
    alphaBlend: true,
    pass: "all",
  });
}

export function renderTextureBillboard(
  ctx: RenderContext,
  center: Vec3Like,
  width: number,
  height: number,
  texture: RgbaTexture,
  brightness: number,
  right: Vec3Like = ctx.basis.right,
  up: Vec3Like = ctx.basis.up,
): void {
  const builder = new MeshBuilder();
  billboardQuad(builder, center, right, up, width, height);
  renderMeshSafe(ctx, builder.build(), texture, brightness, { alphaBlend: true });
}
