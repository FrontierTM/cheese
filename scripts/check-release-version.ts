import packageJson from "../package.json";

const tag = process.argv[2]?.trim() ?? "";
const expected = `v${packageJson.version}`;

if (!tag) {
  console.error(`Usage: bun run scripts/check-release-version.ts v${packageJson.version}`);
  process.exitCode = 1;
} else if (tag !== expected) {
  console.error(
    `Release tag ${JSON.stringify(tag)} does not match package.json version ${packageJson.version} (expected ${expected}).`,
  );
  process.exitCode = 1;
} else {
  console.log(`Release tag ${tag} matches package.json version ${packageJson.version}.`);
}
