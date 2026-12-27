/**
 * Bundle entry for the slim protocol runtime. scripts/build-protocol-runtime.ts
 * resolves `minecraft-data` to ./minecraftDataRuntime so the bundled main
 * process never pulls in the full multi-hundred-megabyte data package.
 */
import rawProtocol from "minecraft-protocol";
import { createFieldSpanExtractor } from "./fieldSpanCodec";
import minecraftData from "./minecraftDataRuntime.cjs";

const canonicalVersions = [...minecraftData.supportedVersions.pc];
const supportedVersions = [...canonicalVersions];
for (const alias of rawProtocol.supportedVersions) {
  if (supportedVersions.includes(alias)) continue;
  const aliasData = minecraftData(alias);
  const matchIndex = aliasData
    ? supportedVersions.findIndex((version) => {
        const data = minecraftData(version);
        return (
          data?.version.minecraftVersion === aliasData.version.minecraftVersion &&
          data?.version.version === aliasData.version.version
        );
      })
    : -1;
  if (matchIndex >= 0) supportedVersions.splice(matchIndex + 1, 0, alias);
  else supportedVersions.push(alias);
}

const protocol = {
  ...rawProtocol,
  supportedVersions,
  defaultVersion: rawProtocol.defaultVersion,
};

const extractPacketFieldMap = createFieldSpanExtractor(
  minecraftData as unknown as (version: string) => { protocol?: unknown } | null,
);

export { extractPacketFieldMap, minecraftData, protocol };
