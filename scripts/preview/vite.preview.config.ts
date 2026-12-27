import { resolve } from "node:path";
import { defineConfig, type UserConfig } from "vite";
import baseConfig from "../../vite.config.ts";

const projectRoot = resolve(import.meta.dirname, "../..");
const base = baseConfig as UserConfig;
const baseAlias = Array.isArray(base.resolve?.alias) ? base.resolve.alias : [];

/** Browser preview config: swaps the Electrobun bridge for a deterministic mock. */
export default defineConfig({
  ...base,
  resolve: {
    ...base.resolve,
    alias: [
      {
        find: /^electrobun\/view$/,
        replacement: resolve(projectRoot, "scripts/preview/electrobun-view-mock.ts"),
      },
      ...baseAlias,
    ],
  },
  server: {
    ...base.server,
    port: 5199,
    strictPort: true,
  },
});
