import { createRequire } from "node:module";
import { dirname, join } from "node:path";

/**
 * Internal helpers from mineflayer-headless-render that are not re-exported by
 * its public entrypoint. Loading them from the installed package keeps the
 * software rasterizer, lighting, and Bedrock model pipeline consistent while
 * Cheese adds nametags, display entities, block/falling-block entities, and
 * physics-driven poses on top.
 */
export interface HeadlessRendererInternals {
  raster: {
    renderMesh: (...args: any[]) => void;
    renderSolidMesh: (...args: any[]) => void;
    makeViewProjection: (...args: any[]) => Float32Array;
  };
  camera: {
    getCameraVP: (
      bot: any,
      width: number,
      height: number,
      opts?: Record<string, unknown>,
    ) => Float32Array;
    EYE_HEIGHT: number;
  };
  light: {
    resolveTime: (bot: any, opts?: Record<string, unknown>) => number;
    dayFactor: (timeOfDay: number) => number;
    combineLight: (sky: number, block: number, factor: number) => number;
    brightness: (level: number) => number;
    entityBrightness: (world: any, entity: any, factor: number, heightmap: any) => number;
  };
  heightmap: {
    getHeightmap: (bot: any) => { top(x: number, z: number): number };
  };
  entityModels: {
    getEntityModel: (name: string, version: string) => any;
    composeEntityMesh: (model: any, entity: any) => any;
  };
  items: {
    itemTexture: (version: string, name: string) => any;
  };
}

let cachedInternals: HeadlessRendererInternals | null = null;

export function getRendererInternals(): HeadlessRendererInternals {
  if (cachedInternals) return cachedInternals;
  const require = createRequire(import.meta.url);
  const packageDir = dirname(require.resolve("mineflayer-headless-render/package.json"));
  const load = (name: string) => require(join(packageDir, "src", name));
  cachedInternals = {
    raster: load("raster.js"),
    camera: load("camera.js"),
    light: load("light.js"),
    heightmap: load("heightmap.js"),
    entityModels: load("entityModels.js"),
    items: load("items.js"),
  } as HeadlessRendererInternals;
  return cachedInternals;
}
