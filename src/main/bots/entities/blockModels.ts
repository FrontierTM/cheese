import { Vec3 } from "vec3";
import { rotateVecY, type Vec3Like } from "./geometry";

export interface RgbaTexture {
  data: Uint8Array | Uint8ClampedArray;
  width: number;
  height: number;
}

export interface LocalMesh {
  positions: Float32Array;
  uvs: Float32Array;
  colors: Float32Array;
  indices: Uint32Array;
}

export interface WorldMesh extends LocalMesh {
  sx: 0;
  sy: 0;
  sz: 0;
}

export interface UpstreamRenderAssets {
  atlasImage: { data: Uint8ClampedArray | Uint8Array; width: number; height: number };
  atlasJson: { textures: Record<string, { u: number; v: number; su: number; sv: number }> };
  blocksStates: Record<string, any>;
}

export const WHITE_TEXTURE: RgbaTexture = {
  data: new Uint8Array([255, 255, 255, 255]),
  width: 1,
  height: 1,
};

const shadeByFace: Record<string, number> = {
  up: 1,
  down: 0.56,
  north: 0.82,
  south: 0.82,
  east: 0.72,
  west: 0.72,
};

const faceCorners: Record<string, readonly [number, number, number, number, number][]> = {
  north: [
    [1, 1, 0, 0, 0],
    [0, 1, 0, 1, 0],
    [0, 0, 0, 1, 1],
    [1, 0, 0, 0, 1],
  ],
  south: [
    [0, 1, 1, 0, 0],
    [1, 1, 1, 1, 0],
    [1, 0, 1, 1, 1],
    [0, 0, 1, 0, 1],
  ],
  east: [
    [1, 1, 1, 0, 0],
    [1, 1, 0, 1, 0],
    [1, 0, 0, 1, 1],
    [1, 0, 1, 0, 1],
  ],
  west: [
    [0, 1, 0, 0, 0],
    [0, 1, 1, 1, 0],
    [0, 0, 1, 1, 1],
    [0, 0, 0, 0, 1],
  ],
  up: [
    [0, 1, 0, 0, 0],
    [1, 1, 0, 1, 0],
    [1, 1, 1, 1, 1],
    [0, 1, 1, 0, 1],
  ],
  down: [
    [0, 0, 1, 0, 0],
    [1, 0, 1, 1, 0],
    [1, 0, 0, 1, 1],
    [0, 0, 0, 0, 1],
  ],
};

const TINTS: Record<number, [number, number, number]> = {
  0: [0.57, 0.74, 0.35],
  1: [0.47, 0.67, 0.34],
  2: [0.25, 0.46, 0.89],
};

const localMeshCache = new Map<string, LocalMesh | null>();
const procTextureCache = new Map<string, RgbaTexture>();

function roundKey(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function colorKey(color: [number, number, number]): string {
  return color.map((channel) => roundKey(channel)).join(",");
}

function variantKeyMatches(key: string, properties: Record<string, string>): boolean {
  if (!key || key === "normal") return true;
  for (const pair of key.split(",")) {
    const [name, expected] = pair.split("=");
    if (!name || expected === undefined) continue;
    const actual = properties[name];
    if (actual !== undefined && String(actual) !== expected) return false;
  }
  return true;
}

function conditionMatches(condition: unknown, properties: Record<string, string>): boolean {
  if (!condition) return true;
  if (Array.isArray(condition)) {
    return condition.some((entry) => conditionMatches(entry, properties));
  }
  if (typeof condition === "string") {
    return condition.split(",").every((pair) => {
      const [name, expected] = pair.split("=");
      if (!name || expected === undefined) return true;
      return String(properties[name] ?? "") === expected;
    });
  }
  if (typeof condition === "object") {
    return Object.entries(condition as Record<string, unknown>).every(([name, expected]) => {
      const actual = String(properties[name] ?? "");
      return Array.isArray(expected)
        ? expected.map(String).includes(actual)
        : String(expected) === actual;
    });
  }
  return true;
}

function pickModels(state: any, properties: Record<string, string>): any[] {
  if (!state) return [];
  if (state.variants) {
    const entries = Object.entries(state.variants as Record<string, any>);
    const matching = entries.find(([key]) => variantKeyMatches(key, properties)) ?? entries[0];
    if (!matching) return [];
    const value = matching[1];
    const models = Array.isArray(value) ? value.map((entry) => entry?.model) : [value?.model];
    return models.filter(Boolean);
  }
  if (Array.isArray(state.multipart)) {
    const matched: any[] = [];
    for (const part of state.multipart) {
      if (!conditionMatches(part?.when, properties)) continue;
      const apply = Array.isArray(part.apply) ? part.apply : [part.apply];
      for (const entry of apply) {
        if (entry?.model) matched.push(entry.model);
      }
    }
    if (matched.length > 0) return matched;
    const first = state.multipart[0]?.apply;
    const fallback = Array.isArray(first) ? first : [first];
    return fallback.map((entry) => entry?.model).filter(Boolean);
  }
  return [];
}

function rotateAroundAxis(
  point: Vec3Like,
  origin: Vec3Like,
  axis: string,
  angleDegrees: number,
): Vec3Like {
  const angle = (angleDegrees * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const x = point.x - origin.x;
  const y = point.y - origin.y;
  const z = point.z - origin.z;
  if (axis === "x") {
    return { x: point.x, y: origin.y + y * cos - z * sin, z: origin.z + y * sin + z * cos };
  }
  if (axis === "y") {
    return { x: origin.x + x * cos + z * sin, y: point.y, z: origin.z - x * sin + z * cos };
  }
  if (axis === "z") {
    return { x: origin.x + x * cos - y * sin, y: origin.y + x * sin + y * cos, z: point.z };
  }
  return point;
}

/** Build a textured cube-model mesh in block-local 0..1 coordinates. */
export function getBlockModelMesh(
  assets: UpstreamRenderAssets,
  blockName: string,
  properties: Record<string, string> = {},
): LocalMesh | null {
  const cacheKey = `${blockName}|${Object.entries(properties)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${key}=${value}`)
    .join(",")}`;
  if (localMeshCache.has(cacheKey)) return localMeshCache.get(cacheKey) ?? null;

  const state = assets.blocksStates?.[blockName];
  const models = pickModels(state, properties);
  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  for (const model of models) {
    const elements = Array.isArray(model?.elements) ? model.elements : [];
    for (const element of elements) {
      const from = element.from;
      const to = element.to;
      if (!Array.isArray(from) || !Array.isArray(to)) continue;
      const rotation = element.rotation as
        | { origin?: number[]; axis?: string; angle?: number }
        | undefined;
      for (const [faceName, face] of Object.entries(element.faces ?? {})) {
        const text = face as any;
        const texture = text?.texture;
        if (!texture || typeof texture.u !== "number") continue;
        const corners = faceCorners[faceName];
        if (!corners) continue;
        const shade = shadeByFace[faceName] ?? 0.8;
        const tint = text.tintindex !== undefined ? TINTS[Number(text.tintindex)] : null;
        const baseIndex = positions.length / 3;
        for (const [xs, ys, zs, us, vs] of corners) {
          let point: Vec3Like = {
            x: xs ? to[0] : from[0],
            y: ys ? to[1] : from[1],
            z: zs ? to[2] : from[2],
          };
          if (rotation && typeof rotation.angle === "number" && rotation.angle !== 0) {
            const origin = rotation.origin ?? [8, 8, 8];
            point = rotateAroundAxis(
              point,
              { x: origin[0] ?? 8, y: origin[1] ?? 8, z: origin[2] ?? 8 },
              rotation.axis ?? "y",
              rotation.angle,
            );
          }
          positions.push(point.x / 16, point.y / 16, point.z / 16);
          uvs.push(texture.u + us * texture.su, texture.v + vs * texture.sv);
          colors.push(shade * (tint?.[0] ?? 1), shade * (tint?.[1] ?? 1), shade * (tint?.[2] ?? 1));
        }
        indices.push(
          baseIndex,
          baseIndex + 1,
          baseIndex + 2,
          baseIndex,
          baseIndex + 2,
          baseIndex + 3,
        );
      }
    }
  }

  const mesh =
    positions.length > 0
      ? {
          positions: Float32Array.from(positions),
          uvs: Float32Array.from(uvs),
          colors: Float32Array.from(colors),
          indices: Uint32Array.from(indices),
        }
      : null;
  localMeshCache.set(cacheKey, mesh);
  return mesh;
}

/** Map a local mesh through an arbitrary point transform into world space. */
export function transformLocalMesh(
  mesh: LocalMesh,
  mapPoint: (point: Vec3Like) => Vec3Like,
): WorldMesh {
  const positions = new Float32Array(mesh.positions.length);
  for (let index = 0; index < mesh.positions.length; index += 3) {
    const mapped = mapPoint({
      x: mesh.positions[index]!,
      y: mesh.positions[index + 1]!,
      z: mesh.positions[index + 2]!,
    });
    positions[index] = mapped.x;
    positions[index + 1] = mapped.y;
    positions[index + 2] = mapped.z;
  }
  return {
    positions,
    uvs: mesh.uvs,
    colors: mesh.colors,
    indices: mesh.indices,
    sx: 0,
    sy: 0,
    sz: 0,
  };
}

/** Accumulates textured or vertex-colored quads into one renderable mesh. */
export class MeshBuilder {
  private readonly positions: number[] = [];
  private readonly uvs: number[] = [];
  private readonly colors: number[] = [];
  private readonly indices: number[] = [];

  quad(
    points: [Vec3Like, Vec3Like, Vec3Like, Vec3Like],
    color: [number, number, number],
    uvRect: [number, number, number, number] = [0, 0, 1, 1],
    perVertexColors?: Array<[number, number, number]>,
  ): this {
    const base = this.positions.length / 3;
    const [u0, v0, u1, v1] = uvRect;
    const uv: [number, number][] = [
      [u0, v0],
      [u1, v0],
      [u1, v1],
      [u0, v1],
    ];
    for (let index = 0; index < 4; index += 1) {
      const point = points[index]!;
      this.positions.push(point.x, point.y, point.z);
      this.uvs.push(uv[index]![0], uv[index]![1]);
      const vertexColor = perVertexColors?.[index] ?? color;
      this.colors.push(vertexColor[0], vertexColor[1], vertexColor[2]);
    }
    this.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    return this;
  }

  box(center: Vec3Like, size: Vec3Like, color: [number, number, number], yaw = 0): this {
    const hx = size.x / 2;
    const hy = size.y / 2;
    const hz = size.z / 2;
    const local = (x: number, y: number, z: number): Vec3 => {
      return rotateVecY({ x: x * hx, y: y * hy, z: z * hz }, yaw).offset(
        center.x,
        center.y,
        center.z,
      );
    };
    const corners = {
      p000: local(-1, -1, -1),
      p001: local(-1, -1, 1),
      p010: local(-1, 1, -1),
      p011: local(-1, 1, 1),
      p100: local(1, -1, -1),
      p101: local(1, -1, 1),
      p110: local(1, 1, -1),
      p111: local(1, 1, 1),
    };
    const shaded = (factor: number): [number, number, number] => [
      color[0] * factor,
      color[1] * factor,
      color[2] * factor,
    ];
    this.quad([corners.p010, corners.p110, corners.p111, corners.p011], shaded(1.0));
    this.quad([corners.p001, corners.p101, corners.p100, corners.p000], shaded(0.56));
    this.quad([corners.p011, corners.p111, corners.p101, corners.p001], shaded(0.84));
    this.quad([corners.p000, corners.p100, corners.p110, corners.p010], shaded(0.84));
    this.quad([corners.p110, corners.p100, corners.p101, corners.p111], shaded(0.74));
    this.quad([corners.p000, corners.p010, corners.p011, corners.p001], shaded(0.74));
    return this;
  }

  ribbon(
    from: Vec3Like,
    to: Vec3Like,
    right: Vec3Like,
    width: number,
    color: [number, number, number],
  ): this {
    const half = right;
    const w = width / 2;
    const a = { x: from.x - half.x * w, y: from.y - half.y * w, z: from.z - half.z * w };
    const b = { x: from.x + half.x * w, y: from.y + half.y * w, z: from.z + half.z * w };
    const c = { x: to.x + half.x * w, y: to.y + half.y * w, z: to.z + half.z * w };
    const d = { x: to.x - half.x * w, y: to.y - half.y * w, z: to.z - half.z * w };
    return this.quad([a, b, c, d], color);
  }

  isEmpty(): boolean {
    return this.indices.length === 0;
  }

  build(): WorldMesh {
    return {
      positions: Float32Array.from(this.positions),
      uvs: Float32Array.from(this.uvs),
      colors: Float32Array.from(this.colors),
      indices: Uint32Array.from(this.indices),
      sx: 0,
      sy: 0,
      sz: 0,
    };
  }
}

export function cameraBasis(vp: Float32Array | number[]): {
  right: Vec3;
  up: Vec3;
} {
  return {
    right: new Vec3(vp[0]!, vp[1]!, vp[2]!).normalize(),
    up: new Vec3(vp[4]!, vp[5]!, vp[6]!).normalize(),
  };
}

export function billboardQuad(
  builder: MeshBuilder,
  center: Vec3Like,
  right: Vec3Like,
  up: Vec3Like,
  width: number,
  height: number,
  color: [number, number, number] = [1, 1, 1],
): void {
  const r = { x: right.x * width * 0.5, y: right.y * width * 0.5, z: right.z * width * 0.5 };
  const u = { x: up.x * height * 0.5, y: up.y * height * 0.5, z: up.z * height * 0.5 };
  const tl = { x: center.x - r.x + u.x, y: center.y - r.y + u.y, z: center.z - r.z + u.z };
  const tr = { x: center.x + r.x + u.x, y: center.y + r.y + u.y, z: center.z + r.z + u.z };
  const br = { x: center.x + r.x - u.x, y: center.y + r.y - u.y, z: center.z + r.z - u.z };
  const bl = { x: center.x - r.x - u.x, y: center.y - r.y - u.y, z: center.z - r.z - u.z };
  builder.quad([tl, tr, br, bl], color);
}

/** Generate a radial soft sprite (projectile glow, experience orb, clouds). */
export function getRadialTexture(
  key: string,
  core: [number, number, number],
  mid: [number, number, number],
  edge: [number, number, number],
  options: { size?: number; hardness?: number; ring?: boolean } = {},
): RgbaTexture {
  const cacheKey = `${key}:${colorKey(core)}:${colorKey(mid)}:${colorKey(edge)}:${options.hardness ?? 1.4}:${options.ring ? 1 : 0}`;
  const cached = procTextureCache.get(cacheKey);
  if (cached) return cached;
  const size = options.size ?? 32;
  const hardness = options.hardness ?? 1.4;
  const data = new Uint8Array(size * size * 4);
  const half = (size - 1) / 2;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dx = (x - half) / half;
      const dy = (y - half) / half;
      const distance = Math.min(1, Math.hypot(dx, dy));
      let alpha = (1 - distance) ** hardness;
      if (options.ring) {
        alpha = Math.max(0, 1 - Math.abs(distance - 0.72) / 0.26) ** 1.2;
      }
      const index = (y * size + x) * 4;
      const blend = Math.min(1, distance * 1.6);
      const r = Math.round(core[0] + (mid[0] - core[0]) * Math.min(1, blend * 2));
      const g = Math.round(core[1] + (mid[1] - core[1]) * Math.min(1, blend * 2));
      const b = Math.round(core[2] + (mid[2] - core[2]) * Math.min(1, blend * 2));
      const outer = Math.max(0, (distance - 0.55) / 0.45);
      data[index] = Math.round(r + (edge[0] - r) * outer);
      data[index + 1] = Math.round(g + (edge[1] - g) * outer);
      data[index + 2] = Math.round(b + (edge[2] - b) * outer);
      data[index + 3] = Math.max(0, Math.min(255, Math.round(alpha * 255)));
    }
  }
  const texture = { data, width: size, height: size };
  procTextureCache.set(cacheKey, texture);
  return texture;
}
