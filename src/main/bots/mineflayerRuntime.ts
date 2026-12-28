import { createRequire } from "node:module";

export type MineflayerModule = typeof import("mineflayer");

let mineflayerPromise: Promise<MineflayerModule> | null = null;
let mineflayerRequire: ReturnType<typeof createRequire> | null = null;

export async function loadMineflayer(): Promise<MineflayerModule> {
  if (!mineflayerPromise) {
    mineflayerPromise = import("mineflayer").then((imported) => {
      const withDefault = imported as unknown as { default?: MineflayerModule };
      return (withDefault.default?.createBot ? withDefault.default : imported) as MineflayerModule;
    });
  }
  return mineflayerPromise;
}

export function resetMineflayerRuntime(): void {
  mineflayerPromise = null;
  mineflayerRequire = null;
}

/**
 * Load a dependency from Mineflayer's own module graph so runtime helpers use
 * the same minecraft-protocol / minecraft-data copies as the bot layer.
 */
export function requireMineflayerDependency<T = unknown>(id: string): T {
  if (!mineflayerRequire) {
    const localRequire = createRequire(import.meta.url);
    mineflayerRequire = createRequire(localRequire.resolve("mineflayer"));
  }
  return mineflayerRequire(id) as T;
}
