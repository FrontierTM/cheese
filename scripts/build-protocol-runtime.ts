/**
 * Bundles minecraft-protocol together with the slim PC-only minecraft-data
 * runtime into src/main/protocol/generated/nmpSlim.js.
 *
 * Bun.build aliases are not applied to CommonJS require() calls in every Bun
 * version, so this build uses an explicit resolver plugin. The generated bundle
 * is what the app imports; tests run the same bundle for production parity.
 *
 * Run with: bun run scripts/build-protocol-runtime.ts
 */
import { mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const shimPath = resolve(projectRoot, "src/main/protocol/minecraftDataRuntime.cts");
const outDir = resolve(projectRoot, "src/main/protocol/generated");

mkdirSync(outDir, { recursive: true });

const result = await Bun.build({
  entrypoints: [resolve(projectRoot, "src/main/protocol/runtimeEntry.ts")],
  target: "bun",
  format: "esm",
  minify: true,
  outdir: outDir,
  naming: "nmpSlim.js",
  plugins: [
    {
      name: "slim-minecraft-data",
      setup(build) {
        build.onResolve({ filter: /^minecraft-data$/ }, () => ({ path: shimPath }));
      },
    },
  ],
});

if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}

for (const output of result.outputs) {
  console.log(
    `Built ${join("src/main/protocol/generated", output.path.split(/[\\/]/).pop() ?? "")} (${(output.size / 1024 / 1024).toFixed(2)} MB)`,
  );
}
