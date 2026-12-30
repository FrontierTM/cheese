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
import { mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const shimPath = resolve(projectRoot, "src/main/protocol/minecraftDataRuntime.cts");
const lengthPrefixedNbtPath = resolve(projectRoot, "src/main/protocol/lengthPrefixedNbt.ts");
const outDir = resolve(projectRoot, "src/main/protocol/generated");
const require = createRequire(import.meta.url);
const realNbtPath = require.resolve("prismarine-nbt");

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
        build.onResolve({ filter: /^prismarine-nbt$/ }, () => ({
          path: realNbtPath,
          namespace: "cheese-nbt-shim",
        }));
        build.onLoad({ filter: /.*/, namespace: "cheese-nbt-shim" }, (args) => {
          const source = readFileSync(args.path, "utf8");
          const appended = `
// Cheese: register the length-prefixed optional NBT datatype used by custom_click_action.
const __cheeseLengthPrefixedNbt = require(${JSON.stringify(lengthPrefixedNbtPath)});
const __cheeseOriginalAddTypesToCompiler = module.exports.addTypesToCompiler;
module.exports.addTypesToCompiler = function (type, compiler) {
  __cheeseOriginalAddTypesToCompiler(type, compiler);
  if (type === "big") {
    const types = __cheeseLengthPrefixedNbt.createLengthPrefixedNbtTypes(module.exports);
    compiler.addTypes(types.compiler);
  }
};
const __cheeseOriginalAddTypesToInterpreter = module.exports.addTypesToInterpreter;
module.exports.addTypesToInterpreter = function (type, proto) {
  __cheeseOriginalAddTypesToInterpreter(type, proto);
  if (type === "big") {
    const types = __cheeseLengthPrefixedNbt.createLengthPrefixedNbtTypes(module.exports);
    proto.addTypes(types.interpreter);
  }
};
module.exports.addTypesToInterperter = module.exports.addTypesToInterpreter;
`;
          return { contents: source + appended, loader: "js" };
        });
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
