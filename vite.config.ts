import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { electrobunViteAliases } from "./.hutch/devkit/api/config/electrobun-vite.ts";

const projectRoot = import.meta.dirname;

const nodeModulesPackage = (names: string) =>
  new RegExp(
    String.raw`[\\/]node_modules[\\/](?:\.pnpm[\\/][^\\/]+[\\/]node_modules[\\/])?(?:${names})[\\/]`,
  );

const vendorGroup = (name: string, packages: string, priority: number) => ({
  name,
  test: nodeModulesPackage(packages),
  priority,
});

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: [
      ...electrobunViteAliases(resolve(projectRoot, ".hutch/devkit")),
      {
        find: /^@\/branding(?=\/|$)/,
        replacement: resolve(projectRoot, "src/renderer/branding"),
      },
      {
        find: /^@shared(?=\/|$)/,
        replacement: resolve(projectRoot, "src/shared"),
      },
      {
        find: /^@\/(?=.)/,
        replacement: `${resolve(projectRoot, "src")}/`,
      },
    ],
  },
  root: "src/renderer",
  build: {
    outDir: "../../dist",
    emptyOutDir: true,
    target: "es2022",
    rolldownOptions: {
      input: {
        main: resolve(projectRoot, "src/renderer/index.html"),
        live: resolve(projectRoot, "src/renderer/live.html"),
      },
      output: {
        codeSplitting: {
          groups: [
            vendorGroup("react-vendor", "react|react-dom|scheduler", 60),
            vendorGroup("motion-vendor", "motion|framer-motion|motion-dom|motion-utils", 50),
            vendorGroup("floating-vendor", "@floating-ui", 40),
            vendorGroup("focus-vendor", "focus-trap|focus-trap-react|tabbable", 40),
            vendorGroup("virtual-vendor", "@tanstack", 40),
            vendorGroup(
              "ui-vendor",
              "lucide-react|tailwind-merge|clsx|usehooks-ts|copy-to-clipboard|quick-lru|fastest-levenshtein|escape-string-regexp|sanitize-filename",
              30,
            ),
            {
              name: "app-shared",
              test: /[\\/]src[\\/](?:shared[\\/]|renderer[\\/](?:components|lib|store|branding)[\\/])/,
              priority: 20,
            },
            {
              name: "app-filters",
              test: /[\\/]src[\\/]renderer[\\/]features[\\/]filters[\\/]/,
              priority: 18,
            },
            {
              name: "app-codecs",
              test: /[\\/]src[\\/]renderer[\\/]features[\\/]codecs[\\/]/,
              priority: 18,
            },
            {
              name: "app-views",
              test: /[\\/]src[\\/]renderer[\\/]features[\\/](?:accounts|boot|errors|home|settings|transfer)[\\/]/,
              priority: 18,
            },
            {
              name: "app-monitor",
              test: /[\\/]src[\\/]renderer[\\/]features[\\/]monitor[\\/]/,
              priority: 10,
            },
          ],
        },
      },
    },
  },
  server: {
    port: 5173,
    strictPort: true,
  },
});
